import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { DynamicBorder, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Container, matchesKey, parseColor, Spacer, Text, truncateToWidth } from "@earendil-works/pi-tui";

const ticketFilename = /^([\da-fA-F]{8})-[^\r\n]+\.md$/;
const summaryType = "tickets-commands.summary";
const summaryTitle = "Ticket run summary";
const typeColumnWidth = 8;

interface Ticket {
	id: string;
	label: string;
}

interface TicketHeader {
	type: string;
	description: string;
	epic: string;
}

interface TicketResult extends Ticket {
	output: string;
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
	[liveQueuesKey]?: Map<string, TicketQueue>;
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

async function* ticketFiles(board: string, status: "1-todo" | "3-done") {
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
		if (!match) continue;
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

function ticketLabel(id: string, header: TicketHeader): string {
	const description = header.epic && header.epic.toLowerCase() !== "n/a"
		? `[${header.epic}] ${header.description}`
		: header.description;
	return `${id} | ${header.type.padEnd(typeColumnWidth)} | ${description}`;
}

async function readTodo(board: string): Promise<Ticket[]> {
	const todo: (Ticket & { filename: string; created: number })[] = [];
	for await (const { id, path, filename, created } of ticketFiles(board, "1-todo")) {
		try {
			const header = readHeader(await readFile(path, "utf8"));
			todo.push({ id, label: ticketLabel(id, header), filename, created });
		} catch (error) {
			// A ticket can move between statuses while the board is being read.
			if (!isMissingPath(error)) throw error;
		}
	}
	return todo.sort((a, b) => b.created - a.created || a.filename.localeCompare(b.filename));
}

export async function resolveTicketIds(cwd: string, prefixes: string[]): Promise<Ticket[]> {
	if (prefixes.length === 0) throw new Error("Usage: pi tickets <id>...");
	const board = await findBoard(cwd);
	const statuses = ["3-done", "1-todo", "2-active"] as const;
	const tickets: Ticket[] = [];

	for (const prefix of prefixes) {
		if (!/^[\da-fA-F]{1,8}$/.test(prefix)) throw new Error(`invalid ticket ID '${prefix}'`);
		const matches: { id: string; path: string }[] = [];
		for (const status of statuses) {
			let filenames: string[];
			try {
				filenames = await readdir(join(board, status));
			} catch (error) {
				if (isMissingPath(error)) continue;
				throw error;
			}
			for (const filename of filenames) {
				const match = ticketFilename.exec(filename);
				if (!match || !match[1].startsWith(prefix)) continue;
				const path = join(board, status, filename);
				if ((await statIfPresent(path))?.isFile()) matches.push({ id: match[1], path });
			}
		}
		if (matches.length > 1) throw new Error(`ambiguous ticket '${prefix}'`);
		if (matches.length === 0) throw new Error(`fatal: ticket not found: ${prefix}`);
		const { id, path } = matches[0];
		tickets.push({ id, label: ticketLabel(id, readHeader(await readFile(path, "utf8"))) });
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

function pickTickets(
	ctx: ExtensionCommandContext,
	tickets: Ticket[],
	selectedCount: number,
	editing: boolean,
): Promise<Ticket[] | undefined> {
	const title = editing ? "Ticket queue" : "Todo tickets";
	const action = editing || !ctx.isIdle() ? "save" : "run";
	return ctx.ui.custom<Ticket[] | undefined>((tui, theme, keys, done) => {
		let cursor = 0;
		let offset = 0;
		const selected = Array.from({ length: selectedCount }, (_, index) => index);
		// Leave room for the picker header, controls, hidden count, and Pi's own UI.
		const pageSize = () => Math.max(1, Math.min(10, tickets.length, tui.terminal.rows - 9));

		return {
			capturesViewportInput: true,
			invalidate() {},
			render(width) {
				const limit = pageSize();
				offset = Math.max(0, Math.min(offset, cursor, tickets.length - limit));
				offset = Math.max(offset, cursor - limit + 1);
				const end = offset + limit;
				const lines = [
					theme.fg("accent", `${title} (${cursor + 1}/${tickets.length}) · ${selected.length} selected`),
				];
				for (let i = offset; i < end; i++) {
					const order = selected.indexOf(i) + 1;
					const row = `${i === cursor ? "> " : "  "}[${order || " "}] ${tickets[i].label}`;
					lines.push(i === cursor ? theme.fg("accent", row) : row);
				}
				lines.push(theme.fg("dim", `↑/↓ move · Space toggle · Enter ${action} · Esc cancel`));
				const hiddenBelow = tickets.length - end;
				lines.push(theme.fg("dim", `${hiddenBelow} ticket${hiddenBelow === 1 ? "" : "s"} hidden below`));
				return lines.map((line) => truncateToWidth(line, width));
			},
			handleInput(data) {
				if (keys.matches(data, "tui.select.cancel")) return done(undefined);
				if (keys.matches(data, "tui.select.confirm")) {
					return done((editing || selected.length ? selected : [cursor]).map((index) => tickets[index]));
				}
				if (matchesKey(data, "space")) {
					const index = selected.indexOf(cursor);
					if (index === -1) selected.push(cursor);
					else selected.splice(index, 1);
				} else if (keys.matches(data, "tui.select.up")) cursor--;
				else if (keys.matches(data, "tui.select.down")) cursor++;
				else if (keys.matches(data, "tui.select.pageUp")) cursor -= pageSize();
				else if (keys.matches(data, "tui.select.pageDown")) cursor += pageSize();
				else if (matchesKey(data, "home")) cursor = 0;
				else if (matchesKey(data, "end")) cursor = tickets.length - 1;
				else return;
				cursor = Math.max(0, Math.min(cursor, tickets.length - 1));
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
					const next: TicketQueue = { current: ticket, pending, useDefaultModel: queue.useDefaultModel };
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
						await replacement.sendUserMessage(`complete ticket ${ticket.id}`);
						await replacement.waitForIdle();
						if (next.closed) return;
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
						completed.push({ id: ticket.id, label: ticket.label, output });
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
			summary.addChild(border);
			for (const { id, label, output } of results) {
				const header = theme.style(id, { fg: pink, bold: true })
					+ theme.style(label.slice(id.length), { fg: descriptionColor });
				summary.addChild(new Text(header, 1, 0));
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
