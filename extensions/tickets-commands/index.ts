import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, truncateToWidth } from "@earendil-works/pi-tui";

const ticketFilename = /^([\da-fA-F]{8})-[^\r\n]+\.md$/;
const summaryType = "tickets-commands.summary";
const summaryTitle = "Ticket run summary";

interface Ticket {
	id: string;
	label: string;
}

interface TicketQueue {
	pending: Ticket[];
	current?: Ticket;
	picker?: Promise<void>;
	advancing?: boolean;
	interrupted?: boolean;
	closed?: boolean;
}

interface PendingModelSelection {
	provider: string;
	id: string;
	error?: string;
}

// Pi reloads the extension when it switches sessions. Share only live ticket
// queues and the model selection being handed to a new ticket session.
const liveQueuesKey = Symbol.for("pi-tickets.live-queues");
const scope = globalThis as typeof globalThis & {
	[liveQueuesKey]?: Map<string, TicketQueue>;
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

function readDescription(content: string): string {
	for (const line of content.split(/\r?\n/)) {
		if (/^---\s*$/.test(line)) break;
		if (line.startsWith("description:")) {
			const description = line.replace(/^description:[ \t]*/, "");
			return stripVTControlCharacters(description).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
		}
	}
	return "";
}

async function readTodo(board: string): Promise<Ticket[]> {
	const todo: (Ticket & { filename: string; created: number })[] = [];
	for await (const { id, path, filename, created } of ticketFiles(board, "1-todo")) {
		try {
			const description = readDescription(await readFile(path, "utf8"));
			todo.push({ id, label: `${id} | ${description}`, filename, created });
		} catch (error) {
			// A ticket can move between statuses while the board is being read.
			if (!isMissingPath(error)) throw error;
		}
	}
	return todo.sort((a, b) => b.created - a.created || a.filename.localeCompare(b.filename));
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

async function runQueue(ctx: ExtensionCommandContext, queue: TicketQueue, completed: Ticket[] = []): Promise<void> {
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
			if (completed.length > 1) {
				const result = await ctx.newSession({
					setup: async (session) => {
						session.appendSessionInfo(summaryTitle);
						session.appendCustomEntry(summaryType, completed.map(({ label }) => `- ${label} — completed`).join("\n"));
					},
				});
				if (result.cancelled) ctx.ui.notify("Opening the ticket run summary was cancelled.", "warning");
			}
			return;
		}

		const selectedModel = ctx.model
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
					const next: TicketQueue = { current: ticket, pending };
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
						completed.push(ticket);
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

export default function ticketsCommands(pi: ExtensionAPI) {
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
	pi.registerEntryRenderer<string>(summaryType, (entry, _options, theme) =>
		new Text(`${theme.fg("accent", summaryTitle)}\n${entry.data ?? ""}`, 1, 0),
	);
	pi.registerCommand("tickets", {
		description: "Select todo tickets or edit the ticket queue",
		handler: async (_args, ctx) => {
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
}
