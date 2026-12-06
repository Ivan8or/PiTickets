import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, truncateToWidth } from "@earendil-works/pi-tui";

const ticketsCli = fileURLToPath(new URL("../bin/tickets", import.meta.url));
const statusKey = "tickets-commands";
const summaryType = "tickets-commands.summary";
const summaryTitle = "Ticket run summary";

interface Ticket {
	id: string;
	label: string;
}

async function listTodo(pi: ExtensionAPI, cwd: string): Promise<Ticket[]> {
	const { stdout, stderr, code, killed } = await pi.exec(ticketsCli, ["list"], { cwd, timeout: 10_000 });
	if (code !== 0 || killed) {
		throw new Error(
			stderr.trim() || (killed ? "tickets list timed out or was stopped" : `tickets list exited with code ${code}`),
		);
	}

	// Preserve the CLI's row format and sort order; skip all other statuses.
	const lines = stdout.split(/\r?\n/);
	const start = lines.indexOf("todo:");
	if (start === -1) throw new Error("tickets list did not return a todo section");
	const tickets: Ticket[] = [];
	for (const line of lines.slice(start + 1)) {
		if (!line.startsWith("  ")) break;
		const match = /^  ([\da-f]{8}) \| (.*)$/i.exec(line);
		if (!match) continue;
		const description = stripVTControlCharacters(match[2]).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
		tickets.push({ id: match[1], label: `${match[1]} | ${description}` });
	}
	return tickets;
}

function pickTickets(ctx: ExtensionCommandContext, tickets: Ticket[]): Promise<Ticket[] | undefined> {
	return ctx.ui.custom<Ticket[] | undefined>((tui, theme, keys, done) => {
		let cursor = 0;
		let offset = 0;
		const selected: number[] = [];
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
					theme.fg("accent", `Todo tickets (${cursor + 1}/${tickets.length}) · ${selected.length} selected`),
				];
				for (let i = offset; i < end; i++) {
					const order = selected.indexOf(i) + 1;
					const row = `${i === cursor ? "> " : "  "}[${order || " "}] ${tickets[i].label}`;
					lines.push(i === cursor ? theme.fg("accent", row) : row);
				}
				lines.push(theme.fg("dim", "↑/↓ move · Space toggle · Enter run · Esc cancel"));
				const hiddenBelow = tickets.length - end;
				lines.push(theme.fg("dim", `${hiddenBelow} ticket${hiddenBelow === 1 ? "" : "s"} hidden below`));
				return lines.map((line) => truncateToWidth(line, width));
			},
			handleInput(data) {
				if (keys.matches(data, "tui.select.cancel")) return done(undefined);
				if (keys.matches(data, "tui.select.confirm")) {
					return done((selected.length ? selected : [cursor]).map((index) => tickets[index]));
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
	}, { blocked: { kind: "question", message: "Select todo tickets" } });
}

async function runTickets(ctx: ExtensionCommandContext, tickets: Ticket[], index = 0): Promise<void> {
	if (index === tickets.length) {
		if (tickets.length > 1) {
			const result = await ctx.newSession({
				setup: async (session) => {
					session.appendSessionInfo(summaryTitle);
					session.appendCustomEntry(summaryType, tickets.map(({ label }) => `- ${label} — completed`).join("\n"));
				},
			});
			if (result.cancelled) ctx.ui.notify("Opening the ticket run summary was cancelled.", "warning");
		}
		return;
	}

	const ticket = tickets[index];
	const result = await ctx.newSession({
		setup: async (session) => {
			session.appendSessionInfo(ticket.label);
		},
		withSession: async (replacement) => {
			// Both the prompt and the next switch must use the new session's context.
			replacement.ui.setStatus(statusKey, `working on ticket: ${ticket.label}`);
			try {
				await replacement.sendUserMessage(`complete ticket ${ticket.id}`);
				await replacement.waitForIdle();
				const reply = replacement.sessionManager.getBranch().findLast(
					(entry) => entry.type === "message" && entry.message.role === "assistant",
				);
				// A settled run can still have been aborted, truncated, or failed.
				if (reply?.type !== "message" || reply.message.role !== "assistant" || reply.message.stopReason !== "stop") {
					replacement.ui.notify(`Ticket ${ticket.id} did not finish normally. Stopping the ticket run.`, "warning");
					return;
				}
			} catch (error) {
				replacement.ui.notify(`Could not run ticket ${ticket.id}: ${error instanceof Error ? error.message : error}`, "error");
				return;
			} finally {
				replacement.ui.setStatus(statusKey, undefined);
			}
			await runTickets(replacement, tickets, index + 1);
		},
	});
	if (result.cancelled) ctx.ui.notify(`Opening the session for ticket ${ticket.id} was cancelled.`, "warning");
}

export default function ticketsCommands(pi: ExtensionAPI) {
	pi.registerEntryRenderer<string>(summaryType, (entry, _options, theme) =>
		new Text(`${theme.fg("accent", summaryTitle)}\n${entry.data ?? ""}`, 1, 0),
	);
	pi.registerCommand("tickets", {
		description: "Select todo tickets to run in separate sessions",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return ctx.ui.notify("/tickets requires interactive mode.", "error");
			if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current response before using /tickets.", "warning");

			let tickets: Ticket[];
			try {
				tickets = await listTodo(pi, ctx.cwd);
			} catch (error) {
				return ctx.ui.notify(`Could not load todo tickets: ${error instanceof Error ? error.message : error}`, "error");
			}
			if (tickets.length === 0) return ctx.ui.notify("No todo tickets.", "info");
			const selected = await pickTickets(ctx, tickets);
			if (selected?.length) await runTickets(ctx, selected);
		},
	});
}
