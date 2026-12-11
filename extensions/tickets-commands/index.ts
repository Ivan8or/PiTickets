import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { DynamicBorder, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Container, matchesKey, parseColor, Spacer, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";

const ticketFilename = /^([\da-fA-F]{8})-[^\r\n]+\.md$/;
const fullTicketId = /^[\da-fA-F]{8}$/;
const ticketStatuses = ["3-done", "1-todo", "2-active"] as const;
type TicketStatus = (typeof ticketStatuses)[number];
const summaryType = "tickets-commands.summary";
const summaryTitle = "Ticket run summary";
const typeColumnWidth = 8;

interface Ticket {
	id: string;
	label: string;
	header?: TicketHeader;
	filename?: string;
	created?: number;
}

interface TicketHeader {
	type: string;
	description: string;
	epic: string;
}

interface TicketResult extends Ticket {
	output: string;
	durationSeconds?: number; // Older sessions stored summaries without timings.
}

interface TicketQueue {
	pending: Ticket[];
	current?: Ticket;
	picker?: Promise<void>;
	advancing?: boolean;
	interrupted?: boolean;
	closed?: boolean;
	useDefaultModel?: boolean; // Do not carry the current session's model into new ticket sessions.
}

interface RunningTicketQueue extends TicketQueue {
	current: Ticket;
	followUps: Set<string>;
	completed: TicketResult[];
}

interface StartupTicketRun {
	ids: string[];
	tickets: Ticket[];
	messages: string[];
	nextMessage: number;
	dispatched: boolean;
}

interface PendingModelSelection {
	provider: string;
	id: string;
	error?: string;
}

// Pi reloads the extension when it switches sessions. Share only live ticket
// queues and the model selection being handed to a new ticket session.
const liveQueuesKey = Symbol.for("pi-tickets.live-queues");
const startupTicketRunKey = Symbol.for("pi-tickets.startup-run");
const startupTicketInvocationSeenKey = Symbol.for("pi-tickets.startup-invocation-seen");
const scope = globalThis as typeof globalThis & {
	[liveQueuesKey]?: Map<string, RunningTicketQueue>;
	[startupTicketRunKey]?: StartupTicketRun;
	[startupTicketInvocationSeenKey]?: boolean;
	__piTicketsPendingModel?: PendingModelSelection;
};
const liveQueues = scope[liveQueuesKey] ??= new Map<string, TicketQueue>();

function isMissingPath(error: unknown): boolean {
	return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

async function statIfPresent(path: string) {
	try {
		return await stat(path);
	} catch (error) {
		if (!isMissingPath(error)) throw error;
	}
}

async function findBoard(cwd: string): Promise<string> {
	let dir = await realpath(cwd);
	while (true) {
		const board = join(dir, ".tickets");
		if ((await statIfPresent(board))?.isDirectory()) return board;
		const parent = dirname(dir);
		if (parent === dir) throw new Error("No .tickets board found in this directory or its parents.");
		dir = parent;
	}
}

async function* ticketFiles(board: string, status: TicketStatus, prefix = "") {
	const dir = join(board, status);
	let filenames: string[];
	try {
		filenames = await readdir(dir);
	} catch (error) {
		if (isMissingPath(error)) return;
		throw error;
	}
	for (const filename of filenames) {
		const match = ticketFilename.exec(filename);
		if (!match || !match[1].startsWith(prefix)) continue;
		const path = join(dir, filename);
		const info = await statIfPresent(path);
		if (info?.isFile()) yield { id: match[1], filename, path, created: info.birthtimeMs || info.mtimeMs };
	}
}

function cleanHeaderValue(value: string): string {
	return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
}

function readHeader(content: string): TicketHeader {
	const header: TicketHeader = { type: "", description: "", epic: "" };
	for (const line of content.split(/\r?\n/)) {
		if (/^---\s*$/.test(line)) break;
		if (line.startsWith("type:")) header.type = cleanHeaderValue(line.replace(/^type:[ \t]*/, ""));
		else if (line.startsWith("epic:")) header.epic = cleanHeaderValue(line.replace(/^epic:[ \t]*/, "")).trim();
		else if (line.startsWith("description:")) {
			header.description = cleanHeaderValue(line.replace(/^description:[ \t]*/, ""));
		}
	}
	return header;
}

export function formatDuration(totalSeconds: number): string {
	const seconds = Math.max(0, Math.round(totalSeconds));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const unit = (value: number, name: string) => `${value} ${value === 1 ? name : `${name}s`}`;
	return `${unit(hours, "hour")} ${unit(minutes, "minute")} ${unit(seconds % 60, "second")}`;
}

function ticketLabel(id: string, header: TicketHeader): string {
	const description = header.epic && header.epic.toLowerCase() !== "n/a"
		? `[${header.epic}] ${header.description}`
		: header.description;
	return `${id} | ${header.type.padEnd(typeColumnWidth)} | ${description}`;
}

function newestFirst(a: Ticket, b: Ticket): number {
	return (b.created ?? 0) - (a.created ?? 0) || (a.filename ?? a.id).localeCompare(b.filename ?? b.id);
}

function isEpic(ticket: Ticket): boolean {
	return ticket.header?.type.trim().toLowerCase() === "epic";
}

async function readTodo(board: string): Promise<Ticket[]> {
	const todo: Ticket[] = [];
	for await (const { id, path, filename, created } of ticketFiles(board, "1-todo")) {
		try {
			const header = readHeader(await readFile(path, "utf8"));
			todo.push({ id, label: ticketLabel(id, header), header, filename, created });
		} catch (error) {
			// A ticket can move between statuses while the board is being read.
			if (!isMissingPath(error)) throw error;
		}
	}
	return todo.sort(newestFirst);
}

async function resolveTicket(board: string, prefix: string) {
	if (!/^[\da-fA-F]{1,8}$/.test(prefix)) throw new Error(`invalid ticket ID '${prefix}'`);
	let match: { id: string; path: string; status: TicketStatus } | undefined;
	for (const status of ticketStatuses) {
		for await (const { id, path } of ticketFiles(board, status, prefix)) {
			if (match) throw new Error(`ambiguous ticket '${prefix}'`);
			match = { id, path, status };
		}
	}
	if (!match) throw new Error(`fatal: ticket not found: ${prefix}`);
	const { id, path, status } = match;
	const header = readHeader(await readFile(path, "utf8"));
	return { id, label: ticketLabel(id, header), header, status };
}

export async function resolveTicketIds(cwd: string, prefixes: string[]): Promise<Ticket[]> {
	if (prefixes.length === 0) throw new Error("Usage: pi tickets <id>...");
	const board = await findBoard(cwd);
	const tickets: Ticket[] = [];
	for (const prefix of prefixes) {
		const { id, label } = await resolveTicket(board, prefix);
		tickets.push({ id, label });
	}
	return tickets;
}

const valueFlags = new Set([
	"--provider", "--model", "--api-key", "--system-prompt", "--append-system-prompt", "--mode", "--name", "-n",
	"--session", "--session-id", "--fork", "--session-dir", "--agent-dir", "--models", "--tools", "-t",
	"--exclude-tools", "-xt", "--thinking", "--extension", "-e", "--skill", "--prompt-template", "--theme",
	"--use-theme", "--tui-mode", "--export",
]);
const booleanFlags = new Set([
	"--continue", "-c", "--resume", "-r", "--no-session", "--no-tools", "-nt", "--no-builtin-tools", "-nbt",
	"--no-extensions", "-ne", "--no-mcp", "--no-skills", "-ns", "--no-prompt-templates", "-np", "--no-themes",
	"--no-context-files", "-nc", "--print", "-p", "--verbose", "--approve", "-a", "--no-approve", "-na",
	"--offline", "--help", "-h", "--version", "-v",
]);

// Pi treats positional arguments as prompts. Recognize the tickets form so its prompts can be intercepted at startup.
export function parseTicketInvocation(args: string[] = process.argv.slice(2)): string[] | undefined {
	let index = 0;
	while (index < args.length && args[index] !== "--" && args[index].startsWith("-")) {
		const flag = args[index].split("=", 1)[0];
		if (valueFlags.has(flag)) index += args[index].includes("=") ? 1 : 2;
		else if (booleanFlags.has(flag)) index++;
		else return undefined;
	}
	if (args[index] === "--") index++;
	return args[index] === "tickets" ? args.slice(index + 1) : undefined;
}

async function readDone(board: string): Promise<Set<string>> {
	const done = new Set<string>();
	for await (const { id } of ticketFiles(board, "3-done")) done.add(id);
	return done;
}

function pruneCompleted(queue: TicketQueue, done: ReadonlySet<string>): void {
	queue.pending = queue.pending.filter(({ id }) => !done.has(id));
}

async function queueFollowUp(queue: RunningTicketQueue, cwd: string, id: string, signal?: AbortSignal): Promise<string> {
	const checkQueue = () => {
		signal?.throwIfAborted();
		if (queue.closed || queue.interrupted || queue.advancing) {
			throw new Error("The current ticket queue is no longer accepting follow-ups.");
		}
		if (queue.picker) throw new Error("Close the /tickets picker before queuing a follow-up.");
	};
	checkQueue();
	if (!fullTicketId.test(id)) throw new Error("Use the full eight-character hexadecimal ticket ID.");
	if (queue.current.id === id) throw new Error(`Ticket ${id} is the current ticket.`);
	if (queue.completed.some((ticket) => ticket.id === id)) throw new Error(`Ticket ${id} already ran in this queue.`);

	const { status, ...ticket } = await resolveTicket(await findBoard(cwd), id);
	checkQueue();
	if (status !== "1-todo") throw new Error(`Ticket ${id} must be in .tickets/1-todo.`);
	if (isEpic(ticket)) throw new Error(`Ticket ${id} is an epic. Queue a follow-up ticket instead.`);

	// Preserve the leading follow-ups in request order. The picker can change that prefix.
	const firstOther = queue.pending.findIndex((pending) => !queue.followUps.has(pending.id));
	const index = firstOther < 0 ? queue.pending.length : firstOther;
	if (queue.pending.slice(0, index).some((pending) => pending.id === id)) {
		return `Ticket ${id} is already queued as an immediate follow-up.`;
	}
	queue.pending = queue.pending.filter((pending) => pending.id !== id);
	queue.pending.splice(index, 0, ticket);
	queue.followUps.add(id);
	return `Queued ticket ${id} as follow-up #${index + 1} after ${queue.current.id}.`;
}

function pickTickets(
	ctx: ExtensionCommandContext,
	tickets: Ticket[],
	selectedCount: number,
	editing: boolean,
): Promise<Ticket[] | undefined> {
	const title = editing ? "Ticket queue" : "Todo tickets";
	const action = editing || !ctx.isIdle() ? "save" : "run";
	return ctx.ui.custom<Ticket[] | undefined>((tui, theme, keys, done) => {
		const epicNames = new Set(tickets.flatMap((ticket) => {
			const epic = ticket.header?.epic;
			return isEpic(ticket) && epic && epic.toLowerCase() !== "n/a" ? [epic] : [];
		}));
		// Keep children in the full list for nested views and queue selection, not in the root rows.
		const rootTickets = tickets.filter((ticket) => isEpic(ticket) || !epicNames.has(ticket.header?.epic ?? ""));
		const root = { title, tickets: rootTickets, cursor: 0, offset: 0 };
		let view = root;
		// Keep one selection order across both views, but never select an epic row.
		const selected = tickets.slice(0, selectedCount).filter((ticket) => !isEpic(ticket));
		// Leave room for the picker header, controls, hidden count, and Pi's own UI.
		const pageSize = () => Math.max(1, Math.min(10, view.tickets.length, tui.terminal.rows - 9));

		return {
			capturesViewportInput: true,
			invalidate() {},
			render(width) {
				const limit = pageSize();
				const count = view.tickets.length;
				view.offset = Math.max(0, Math.min(view.offset, view.cursor, count - limit));
				view.offset = Math.max(view.offset, view.cursor - limit + 1);
				const end = Math.min(count, view.offset + limit);
				const lines = [
					theme.fg("accent", `${view.title} (${count ? view.cursor + 1 : 0}/${count}) · ${selected.length} selected`),
				];
				if (!count) lines.push(theme.fg("muted", "No child todo tickets."));
				for (let i = view.offset; i < end; i++) {
					const ticket = view.tickets[i];
					const order = selected.findIndex(({ id }) => id === ticket.id) + 1;
					const row = `${i === view.cursor ? "> " : "  "}[${order || " "}] ${ticket.label}`;
					lines.push(i === view.cursor ? theme.fg("accent", row) : row);
				}
				const controls = view === root
					? `↑/↓ move · Space toggle/open · Enter ${action}/open · Esc cancel`
					: `↑/↓ move · Space toggle · Enter ${action} · Esc back`;
				lines.push(theme.fg("dim", controls));
				const hiddenBelow = count - end;
				lines.push(theme.fg("dim", `${hiddenBelow} ticket${hiddenBelow === 1 ? "" : "s"} hidden below`));
				return lines.map((line) => truncateToWidth(line, width));
			},
			handleInput(data) {
				if (keys.matches(data, "tui.select.cancel")) {
					if (view === root) return done(undefined);
					view = root;
					tui.requestRender();
					return;
				}
				const confirm = keys.matches(data, "tui.select.confirm");
				if (confirm || matchesKey(data, "space")) {
					const ticket = view.tickets[view.cursor];
					if (ticket && isEpic(ticket)) {
						const epic = ticket.header?.epic;
						view = {
							title: `${title} › ${epic || ticket.id}`,
							tickets: tickets.filter((child) =>
								!isEpic(child) && epic && epic.toLowerCase() !== "n/a" && child.header?.epic === epic,
							).sort(newestFirst),
							cursor: 0,
							offset: 0,
						};
					} else if (confirm) {
						if (editing || selected.length) return done(selected);
						if (ticket) return done([ticket]);
						return;
					} else if (ticket) {
						const index = selected.findIndex(({ id }) => id === ticket.id);
						if (index === -1) selected.push(ticket);
						else selected.splice(index, 1);
					}
				} else if (keys.matches(data, "tui.select.up")) view.cursor--;
				else if (keys.matches(data, "tui.select.down")) view.cursor++;
				else if (keys.matches(data, "tui.select.pageUp")) view.cursor -= pageSize();
				else if (keys.matches(data, "tui.select.pageDown")) view.cursor += pageSize();
				else if (matchesKey(data, "home")) view.cursor = 0;
				else if (matchesKey(data, "end")) view.cursor = view.tickets.length - 1;
				else return;
				view.cursor = Math.max(0, Math.min(view.cursor, view.tickets.length - 1));
				tui.requestRender();
			},
		};
	}, { blocked: { kind: "question", message: editing ? "Edit ticket queue" : "Select todo tickets" } });
}

async function editQueue(ctx: ExtensionCommandContext, queue: TicketQueue, editing: boolean): Promise<void> {
	let todo: Ticket[];
	let done: Set<string>;
	try {
		const board = await findBoard(ctx.cwd);
		[todo, done] = await Promise.all([readTodo(board), readDone(board)]);
	} catch (error) {
		if (!queue.closed) ctx.ui.notify(`Could not load todo tickets: ${error instanceof Error ? error.message : error}`, "error");
		return;
	}
	if (queue.closed) return;
	pruneCompleted(queue, done);

	// Show queued tickets first in run order, then the unselected todo rows.
	const available = new Map(todo.filter(({ id }) => !done.has(id)).map((ticket) => [ticket.id, ticket]));
	if (queue.current) available.delete(queue.current.id);
	const queued = queue.pending.map((ticket) => {
		const latest = available.get(ticket.id) ?? ticket;
		available.delete(ticket.id);
		return latest;
	});
	const tickets = [...queued, ...available.values()];
	if (tickets.length === 0) return ctx.ui.notify("No todo tickets.", "info");
	const selected = await pickTickets(ctx, tickets, queued.length, editing);
	if (selected && !queue.closed && !queue.interrupted) queue.pending = selected;
}

async function runQueue(ctx: ExtensionCommandContext, queue: TicketQueue, completed: TicketResult[] = []): Promise<void> {
	try {
		while (!queue.closed && !queue.interrupted) {
			await ctx.waitForIdle();
			if (queue.closed || queue.interrupted) return;
			if (queue.picker) {
				await queue.picker;
				continue;
			}
			if (!ctx.isIdle()) continue;

			queue.advancing = true;
			if (queue.pending.length) {
				const done = await readDone(await findBoard(ctx.cwd));
				if (queue.closed || queue.interrupted) return;
				pruneCompleted(queue, done);
			}
			// Another turn may have started while we checked the board.
			if (ctx.isIdle()) break;
			queue.advancing = false;
		}
		if (queue.closed || queue.interrupted) return;
		const [ticket, ...pending] = queue.pending;
		queue.pending = [];
		if (!ticket) {
			if (completed.length > 0) {
				const result = await ctx.newSession({
					setup: async (session) => {
						session.appendSessionInfo(summaryTitle);
						session.appendCustomEntry(summaryType, completed);
					},
				});
				if (result.cancelled) ctx.ui.notify("Opening the ticket run summary was cancelled.", "warning");
			}
			return;
		}

		const selectedModel = !queue.useDefaultModel && ctx.model
			? { provider: ctx.model.provider, id: ctx.model.id }
			: undefined;
		if (selectedModel) scope.__piTicketsPendingModel = selectedModel;
		try {
			const result = await ctx.newSession({
				setup: async (session) => {
					session.appendSessionInfo(ticket.label);
				},
				withSession: async (replacement) => {
					const id = replacement.sessionManager.getSessionId();
					const next: RunningTicketQueue = {
						current: ticket, pending, followUps: new Set(), completed, useDefaultModel: queue.useDefaultModel,
					};
					liveQueues.set(id, next);
					try {
						const currentModel = replacement.model;
						if (
							selectedModel &&
							(selectedModel.error ||
								currentModel?.provider !== selectedModel.provider ||
								currentModel?.id !== selectedModel.id)
						) {
							replacement.ui.notify(
								selectedModel.error ?? `Could not select ${selectedModel.provider}/${selectedModel.id} for ticket completion.`,
								"error",
							);
							return;
						}
						const started = performance.now();
						await replacement.sendUserMessage(`complete ticket ${ticket.id}`);
						await replacement.waitForIdle();
						if (next.closed) return;
						const durationSeconds = Math.round((performance.now() - started) / 1000);
						const reply = replacement.sessionManager.getBranch().findLast(
							(entry) => entry.type === "message" && entry.message.role === "assistant",
						);
						if (
							next.interrupted ||
							reply?.type !== "message" ||
							reply.message.role !== "assistant" ||
							reply.message.stopReason !== "stop"
						) {
							next.interrupted = true;
							replacement.ui.notify(`Ticket ${ticket.id} did not finish normally. Stopping the ticket run.`, "warning");
							return;
						}
						const text = reply.message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
						// Text preserves terminal escapes, so strip controls while keeping line breaks and tabs.
						const output = stripVTControlCharacters(text)
							.replace(/\r\n?/g, "\n")
							.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
							.trimEnd();
						completed.push({ id: ticket.id, label: ticket.label, output, durationSeconds });
						await runQueue(replacement, next, completed);
					} catch (error) {
						if (!next.closed) {
							replacement.ui.notify(
								`Could not run ticket ${ticket.id}: ${error instanceof Error ? error.message : error}`,
								"error",
							);
						}
					} finally {
						next.closed = true;
						if (liveQueues.get(id) === next) liveQueues.delete(id);
					}
				},
			});
			if (result.cancelled) ctx.ui.notify(`Opening the session for ticket ${ticket.id} was cancelled.`, "warning");
		} finally {
			if (scope.__piTicketsPendingModel === selectedModel) scope.__piTicketsPendingModel = undefined;
		}
	} catch (error) {
		if (!queue.closed) ctx.ui.notify(`Could not advance the ticket queue: ${error instanceof Error ? error.message : error}`, "error");
	} finally {
		queue.advancing = false;
	}
}

export default function ticketsCommands(pi: ExtensionAPI): void | Promise<void> {
	const register = () => {
		const foreign: TicketQueue = { pending: [] };
		let waiting = false;
		pi.registerTool({
			name: "queue_ticket",
			label: "Queue Ticket",
			description: "Queue an existing todo ticket as an immediate follow-up during a live /tickets run. "
				+ "Does not create a ticket or start a run.",
			promptGuidelines: [
				"Use queue_ticket only during a live /tickets run for a direct follow-up that should run right after the current ticket. "
				+ "For other new tickets, write the ticket file to .tickets/1-todo and leave it for the user to select with /tickets.",
			],
			parameters: Type.Object({
				id: Type.String({ pattern: fullTicketId.source, description: "Full eight-character hexadecimal ticket ID" }),
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { id }, signal, _onUpdate, ctx) {
				const queue = liveQueues.get(ctx.sessionManager.getSessionId());
				if (!queue) throw new Error("No live ticket run. Leave the ticket in .tickets/1-todo for the user to select with /tickets.");
				const text = await queueFollowUp(queue, ctx.cwd, id, signal);
				return { content: [{ type: "text", text }], details: { id } };
			},
		});
		pi.on("session_shutdown", (_event, ctx) => {
			foreign.closed = true;
			const id = ctx.sessionManager.getSessionId();
			const current = liveQueues.get(id);
			if (current) {
				current.closed = true;
				liveQueues.delete(id);
			}
		});
		pi.on("session_start", async (event, ctx) => {
			if (event.reason !== "new") return;
			const pending = scope.__piTicketsPendingModel;
			if (!pending) return;
			scope.__piTicketsPendingModel = undefined;

			const model = ctx.modelRegistry.find(pending.provider, pending.id);
			if (!model) {
				pending.error = `Model ${pending.provider}/${pending.id} is not available in the ticket session.`;
				return;
			}
			try {
				if (!(await pi.setModel(model))) {
					pending.error = `Could not select ${pending.provider}/${pending.id} for ticket completion.`;
				}
			} catch (error) {
				const detail = error instanceof Error ? error.message : error;
				pending.error = `Could not select ${pending.provider}/${pending.id}: ${detail}`;
			}
		});
		pi.on("agent_settled", (event, ctx) => {
			// Pi can become idle because a turn was interrupted or its session was switched.
			if (!event.aborted) return;
			const queue = liveQueues.get(ctx.sessionManager.getSessionId());
			if (queue) queue.interrupted = true;
			else foreign.pending = [];
		});
		pi.registerEntryRenderer<TicketResult[] | string>(summaryType, (entry, _options, theme) => {
			const results = entry.data;
			// Older sessions stored one plain-text summary instead of per-ticket data.
			if (!Array.isArray(results)) return new Text(results ?? "", 1, 0);

			// Use darker colors against light themes so descriptions and replies stay readable.
			const light = theme.appearance === "light";
			const pink = parseColor(light ? "#a91e65" : "#ff8ac9");
			const descriptionColor = light ? "text" : parseColor("#ffffff");
			const gray = parseColor(light ? "#5e5e5e" : "#a8a8a8");
			const summary = new Container();
			const border = new DynamicBorder((line) => theme.fg("borderAccent", line));
			const totalSeconds = results.reduce((total, result) => total + (result.durationSeconds ?? 0), 0);
			summary.addChild(new Text(theme.style(`Total time: ${formatDuration(totalSeconds)}`, { fg: gray }), 1, 0));
			summary.addChild(border);
			for (const { id, label, output, durationSeconds } of results) {
				const time = theme.style(formatDuration(durationSeconds ?? 0), { fg: gray });
				summary.addChild({
					invalidate() {},
					render(width: number) {
						const header = theme.style(id, { fg: pink, bold: true })
							+ theme.style(label.slice(id.length), { fg: descriptionColor });
						const inner = Math.max(1, width - 2);
						const headerWidth = visibleWidth(header);
						const timeWidth = visibleWidth(time);
						// Keep the ticket description readable by moving the timing to its own
						// right-aligned line when the header leaves no room for both.
						if (headerWidth + 2 + timeWidth > inner) {
							const lines = [` ${truncateToWidth(header, inner, "")} `];
							if (timeWidth <= inner) lines.push(`${" ".repeat(Math.max(0, width - 1 - timeWidth))}${time} `);
							return lines;
						}
						const padding = " ".repeat(inner - headerWidth - timeWidth);
						return [` ${header}${padding}${time} `];
					},
				});
				summary.addChild(new Spacer(1));
				summary.addChild(new Text(theme.style(output || "(No final assistant text.)", { fg: gray }), 1, 0));
				summary.addChild(border);
			}
			return summary;
		});
		// Pi submits `tickets` and each positional ID as separate initial prompts. Consume them before the model sees them.
		pi.on("input", (event) => {
			const startup = scope[startupTicketRunKey];
			if (!startup || startup.dispatched) return;
			if (event.text !== startup.messages[startup.nextMessage]) {
				scope[startupTicketRunKey] = undefined;
				return;
			}
			startup.nextMessage++;
			if (startup.nextMessage === startup.messages.length) {
				startup.dispatched = true;
				setTimeout(() => pi.sendUserMessage("/tickets", { expandPromptTemplates: true }), 0);
			}
			return { action: "handled" };
		});
		pi.registerCommand("tickets", {
			description: "Run ticket IDs or select/edit the ticket queue",
			handler: async (args, ctx) => {
				const startup = scope[startupTicketRunKey];
				if (startup?.dispatched) {
					scope[startupTicketRunKey] = undefined;
					if (ctx.mode !== "tui") return ctx.ui.notify("pi tickets requires interactive mode.", "error");
					if (startup.ids.length > 0) {
						void runQueue(ctx, { pending: startup.tickets, useDefaultModel: true });
						return;
					}
					// A bare `pi tickets` opens the picker instead of starting an empty run.
				}
				if (args.trim()) {
					if (ctx.mode !== "tui") return ctx.ui.notify("/tickets requires interactive mode.", "error");
					try {
						const tickets = await resolveTicketIds(ctx.cwd, args.trim().split(/\s+/));
						void runQueue(ctx, { pending: tickets, useDefaultModel: true });
					} catch (error) {
						ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
					}
					return;
				}
				if (ctx.mode !== "tui") return ctx.ui.notify("/tickets requires interactive mode.", "error");
				const queue = liveQueues.get(ctx.sessionManager.getSessionId()) ?? foreign;
				if (queue.closed || queue.advancing || queue.picker) return;
				queue.picker = editQueue(ctx, queue, waiting || Boolean(queue.current));
				try {
					await queue.picker;
				} finally {
					queue.picker = undefined;
				}
				if (queue === foreign && !waiting && !queue.closed && queue.pending.length) {
					waiting = true;
					// Return control to the editor so /tickets can be opened again while we wait.
					void runQueue(ctx, queue).finally(() => { waiting = false; });
				}
			},
		});
	};

	if (scope[startupTicketInvocationSeenKey]) {
		register();
		return;
	}
	scope[startupTicketInvocationSeenKey] = true;
	const ids = parseTicketInvocation();
	if (!ids) {
		register();
		return;
	}
	return (async () => {
		const tickets = ids.length > 0 ? await resolveTicketIds(process.cwd(), ids) : [];
		if (!process.stdin.isTTY || !process.stdout.isTTY) {
			throw new Error("pi tickets requires an interactive terminal.");
		}
		scope[startupTicketRunKey] = {
			ids,
			tickets,
			messages: ["tickets", ...ids],
			nextMessage: 0,
			dispatched: false,
		};
		register();
	})();
}
