import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { getKeybindings, parseColor, visibleWidth } from "@earendil-works/pi-tui";

// Load the extension from an installation that has no bundled CLI.
const installation = mkdtempSync(join(tmpdir(), "pi-tickets-extension-"));
after(() => rmSync(installation, { recursive: true, force: true }));
writeFileSync(join(installation, "package.json"), JSON.stringify({ type: "module" }));
cpSync(new URL("../extensions/", import.meta.url), join(installation, "extensions"), { recursive: true });
const dependencies = join(installation, "node_modules", "@earendil-works");
mkdirSync(dependencies, { recursive: true });
const tuiPackage = findPackageJSON("@earendil-works/pi-tui", import.meta.url);
symlinkSync(dirname(tuiPackage), join(dependencies, "pi-tui"), "junction");
const codingAgentPackage = findPackageJSON("@earendil-works/pi-coding-agent", import.meta.url);
symlinkSync(dirname(codingAgentPackage), join(dependencies, "pi-coding-agent"), "junction");
const { SessionManager, Theme } = await import(pathToFileURL(join(dirname(codingAgentPackage), "dist", "index.js")));
const {
	default: ticketsCommands,
	parseTicketHeader,
	parseTicketInvocation,
	resolveTicketIds,
	roundCreationTimeMs,
} = await import(pathToFileURL(join(installation, "extensions", "tickets-commands", "index.ts")));

const [a, b, c, d] = ["00000001", "00000002", "00000003", "00000004"];
const typeColumn = (value) => value.padEnd(8);
const label = (id) => `${id} | ${typeColumn("chore")} | Test ticket ${id}`;
const defaultOutput = "Finished the test ticket.";
const summaryResults = (...ids) => ids.map((id) => ({ id, label: label(id), output: defaultOutput }));
const testTheme = (appearance) => new Theme(
	{ borderAccent: "#a67de3", text: "#333333", muted: "#777777", thinkingXhigh: "" },
	{ selectedBg: "" }, "truecolor", { appearance },
);
const summaryTheme = testTheme("dark");
const plainLines = (lines) => lines.flatMap((line) => {
	const text = stripVTControlCharacters(line).trim();
	const plain = text.replace(/\s*\d+ hours? \d+ minutes? \d+ seconds?$/, "");
	// Rows that only hold a right-aligned duration add no readable content.
	return plain !== text && plain === "" ? [] : [plain];
});
const rule = "─".repeat(80);
const keys = {
	up: "\x1b[A", down: "\x1b[B", pageUp: "\x1b[5~", pageDown: "\x1b[6~",
	home: "\x1b[H", end: "\x1b[F", space: " ", enter: "\r", escape: "\x1b", delete: "\x1b[3~",
};
let nextSessionId = 0;

function harness(t, ids = [a, b, c, d], options = {}) {
	const defaultModel = options.defaultModel ?? { provider: "test", id: "default" };
	const selectedModel = Object.hasOwn(options, "selectedModel") ? options.selectedModel : defaultModel;
	const models = options.models ?? [defaultModel, selectedModel].filter(Boolean);
	const cwd = mkdtempSync(join(tmpdir(), "pi-tickets-"));
	const sessionDirectory = join(cwd, "sessions");
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const board = join(cwd, ".tickets");
	for (const dir of ["1-todo", "2-active", "3-done"]) mkdirSync(join(board, dir), { recursive: true });
	const path = (dir, id, name = "example") => join(board, dir, `${id}-${name}.md`);
	const addTicket = (id, name = "example", description = `Test ticket ${id}`, { type = "chore", epic } = {}) => {
		writeFileSync(path("1-todo", id, name),
			`type: ${type}\ndescription: ${description}\n${epic === undefined ? "" : `epic: ${epic}\n`}---\n`);
	};
	const moveTicket = (id, from, to, newName) => renameSync(path(from, id), path(to, id, newName));
	ids.forEach((id) => addTicket(id));

	const sessions = [];
	const prompts = [];
	const promptModels = [];
	const notifications = [];
	const summaries = [];
	let current;

	function openSession(
		runFinished,
		initialModel = defaultModel,
		sessionManager = SessionManager.create(cwd, sessionDirectory),
	) {
		let sessionModel = initialModel;
		const id = `test-session-${++nextSessionId}`;
		const hooks = new Map();
		const entryRenderers = new Map();
		const switched = Promise.withResolvers();
		let command, pickerReady, turn;
		let closed = false;
		const ctx = {
			mode: "tui",
			cwd,
			get model() { return sessionModel; },
			modelRegistry: {
				find(provider, modelId) {
					return models.find((model) => model.provider === provider && model.id === modelId);
				},
			},
			isIdle: () => !turn,
			waitForIdle: async () => { await turn?.promise; },
			sessionManager: {
				getSessionId: () => id,
				getBranch: () => sessionManager.getBranch(),
			},
			ui: {
				notify: (text, type) => notifications.push([text, type]),
				custom: (factory) => new Promise((done) => pickerReady.resolve(factory(
					{ terminal: { rows: options.rows ?? 24 }, requestRender() {} },
					{ fg: (_color, line) => line }, getKeybindings(), done,
				))),
			},
			async newSession({ setup, withSession }) {
				assert.equal(closed, false, "Do not switch from a closed session");
				assert.equal(turn, undefined, "Do not switch during a turn");
				await hooks.get("session_shutdown")({}, ctx);
				closed = true;
				const finished = Promise.withResolvers();
				const replacementManager = SessionManager.create(cwd, sessionDirectory);
				const session = openSession(finished.promise, defaultModel, replacementManager);
				await session.startNewSession();
				await setup({
					appendSessionInfo: (name) => replacementManager.appendSessionInfo(name),
					appendCustomEntry: (type, data) => {
						const normalized = Array.isArray(data)
							? data.map(({ id, label, output }) => ({ id, label, output }))
							: data;
						summaries.push(normalized);
						replacementManager.appendCustomEntry(type, data);
					},
				});
				session.title = replacementManager.getSessionName();
				const run = withSession?.(session.ctx);
				switched.resolve(session);
				await run;
				finished.resolve();
				return { cancelled: false };
			},
			sendUserMessage(prompt) {
				assert.equal(turn, undefined);
				prompts.push(prompt);
				promptModels.push(sessionModel);
				sessionManager.appendMessage({ role: "user", content: prompt, timestamp: Date.now() });
				turn = Promise.withResolvers();
				return turn.promise;
			},
		};
		ticketsCommands({
			on: (event, callback) => hooks.set(event, callback),
			registerEntryRenderer: (type, renderer) => entryRenderers.set(type, renderer),
			registerCommand: (_name, { handler }) => { command = handler; },
			setModel: async (model) => { sessionModel = model; return true; },
		});
		current = {
			ctx,
			model: () => sessionModel,
			selectModel: (model) => { sessionModel = model; },
			startNewSession: async () => { await hooks.get("session_start")?.({ reason: "new" }, ctx); },
			switched: switched.promise,
			runFinished,
			renderCustomEntries: (width = 80, theme = summaryTheme) => sessionManager.getBranch().flatMap((entry) => {
				if (entry.type !== "custom") return [];
				const component = entryRenderers.get(entry.customType)?.(entry, {}, theme);
				return component?.render(width) ?? [];
			}),
			appendAssistant(content, stopReason) {
				sessionManager.appendMessage({
					role: "assistant",
					content,
					api: "test-api",
					provider: sessionModel.provider,
					model: sessionModel.id,
					usage: {
						input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason,
					timestamp: Date.now(),
				});
			},
			async finish({ aborted = false, stopReason = "stop", content = [{ type: "text", text: defaultOutput }] } = {}) {
				assert.ok(turn, "There must be a turn to finish");
				this.appendAssistant(content, stopReason);
				await hooks.get("agent_settled")({ aborted }, ctx);
				const settled = turn;
				turn = undefined;
				settled.resolve();
				await setImmediate();
			},
			async runTickets(ids) {
				await command(ids.join(" "), ctx);
				await setImmediate();
			},
			async pick({ empty = false } = {}) {
				pickerReady = Promise.withResolvers();
				const handled = command("", ctx);
				const component = await Promise.race([pickerReady.promise, handled]);
				if (empty) return assert.equal(component, undefined, "Expected no picker");
				assert.ok(component, "Expected /tickets to open a picker");
				const press = (key) => component.handleInput(keys[key]);
				const rows = () => component.render(80).flatMap((line) => {
					const row = /^[> ] \[([\d ]+)\] ([\da-f]{8}) \|/i.exec(line);
					return row ? [{ id: row[2], order: Number(row[1]) }] : [];
				});
				const highlight = (id) => {
					press("home");
					// Render every step so the viewport follows the highlight across pages.
					for (let i = 0; i < 1000; i++) {
						if (component.render(80).some((line) => line.startsWith("> ") && line.includes(`] ${id} |`))) return;
						press("down");
					}
					assert.fail(`Ticket ${id} is not in the current view`);
				};
				return {
					press,
					highlight,
					lines: (width = 80) => component.render(width),
					ids: () => rows().map(({ id }) => id),
					selected: () => rows().filter(({ order }) => order).sort((x, y) => x.order - y.order).map(({ id }) => id),
					toggle(id) {
						highlight(id);
						press("space");
					},
					async close(key = "enter") {
						press(key);
						await handled;
						await setImmediate();
					},
				};
			},
		};
		sessions.push(current);
		return current;
	}

	return {
		origin: openSession(undefined, selectedModel),
		sessionDirectory,
		sessions,
		prompts,
		promptModels,
		notifications,
		summaries,
		addTicket,
		moveTicket,
		current: () => current,
	};
}

test("runs a ticket from its parent board using the filename ID and header description", async (t) => {
	const app = harness(t, []);
	const id = "Ab12cD34";
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	writeFileSync(join(todo, `${id}-rename-example-to-deadbeef.md`),
		"type: chore\r\ndescription:\tRename \x1b[31mthe example\x1b[0m\r\n---\r\ndescription: Not the header\r\n");
	writeFileSync(join(todo, "notes-deadbeef.md"), "description: Invalid filename\n---\n");
	mkdirSync(join(todo, "deadbeef-not-a-file.md"));
	app.origin.ctx.cwd = join(app.origin.ctx.cwd, "src", "nested");
	mkdirSync(app.origin.ctx.cwd, { recursive: true });

	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids(), [id]);
	await picker.close();
	const first = await app.origin.switched;
	assert.equal(first.title, `${id} | ${typeColumn("chore")} | Rename the example`);
	assert.deepEqual(app.prompts, [`complete ticket ${id}`]);
	await first.finish();
	await first.runFinished;
	assert.equal(app.current().title, "Ticket run summary");
	assert.deepEqual(plainLines(app.current().renderCustomEntries()), ["Total time:", rule, `${id} | ${typeColumn("chore")} | Rename the example`, "", defaultOutput, rule]);
});

test("parses frontmatter headers and needs without breaking legacy headers", async (t) => {
	const app = harness(t, []);
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	const epicContent = "---\r\ndescription: Run the launch\r\ntype: epic\r\nepic: Launch Ready\r\nneeds: null\r\n---\r\n# Context\r\ndescription: Body only\r\n";
	const childContent = `---\ntype: feature\ndescription: Build the site\nepic: Launch Ready\nneeds: ${a}\n---\n# Context\n`;
	const standaloneContent = "---\ntype: chore\ndescription: Handle alerts\nepic: null\nneeds: null\n---\n";
	writeFileSync(join(todo, `${a}-launch-epic.md`), epicContent);
	writeFileSync(join(todo, `${b}-build-site.md`), childContent);
	writeFileSync(join(todo, `${c}-handle-alerts.md`), standaloneContent);

	assert.deepEqual(parseTicketHeader(epicContent), {
		type: "epic", description: "Run the launch", epic: "Launch Ready", needs: "null",
	});
	assert.deepEqual(parseTicketHeader(childContent), {
		type: "feature", description: "Build the site", epic: "Launch Ready", needs: a,
	});
	assert.deepEqual(parseTicketHeader("type: chore\ndescription: Legacy ticket\n---\n# Context\n"), {
		type: "chore", description: "Legacy ticket", epic: "", needs: "",
	});
	assert.deepEqual(await resolveTicketIds(app.origin.ctx.cwd, [a, b, c]), [
		{ id: a, label: `${a} | ${typeColumn("epic")} | [Launch Ready] Run the launch` },
		{ id: b, label: `${b} | ${typeColumn("feature")} | [Launch Ready] Build the site` },
		{ id: c, label: `${c} | ${typeColumn("chore")} | Handle alerts` },
	]);

	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids().sort(), [a, c]);
	picker.highlight(a);
	picker.press("enter");
	assert.deepEqual(picker.ids(), [b]);
	picker.press("escape");
	await picker.close("escape");
});

test("prefixes epic descriptions in picker labels, ticket sessions, and summaries", async (t) => {
	const app = harness(t, []);
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	const expected = [
		{ id: b, label: `${b} | ${typeColumn("feature")} | [Launch Ready] Build the site` },
		{ id: a, label: `${a} | ${typeColumn("epic")} | [Launch Ready] Run the launch` },
	];
	writeFileSync(join(todo, `${a}-example.md`),
		"description: Run the launch\ntype: epic\nepic: Launch Ready\n---\n");
	writeFileSync(join(todo, `${b}-example.md`),
		"description: Build the site\ntype: feature\nepic: Launch Ready\n---\n");
	assert.deepEqual(await resolveTicketIds(app.origin.ctx.cwd, [b, a]), expected);

	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids(), [a]);
	assert.ok(picker.lines().some((line) => line.endsWith(expected[1].label)));
	picker.toggle(a);
	assert.deepEqual(picker.ids(), [b]);
	assert.ok(picker.lines().some((line) => line.endsWith(expected[0].label)));
	picker.press("escape"); // Return to the root without cancelling the picker.
	await picker.close("escape");
	// Explicit IDs can still run an epic; only picker activation opens its child view.
	await app.origin.runTickets([b, a]);
	const first = await app.origin.switched;
	assert.equal(first.title, expected[0].label);
	await first.finish();
	const second = await first.switched;
	assert.equal(second.title, expected[1].label);
	await second.finish();
	await first.runFinished;
	assert.deepEqual(app.summaries, [expected.map((ticket) => ({ ...ticket, output: defaultOutput }))]);
	assert.deepEqual(plainLines(app.current().renderCustomEntries()), [
		"Total time:", rule, expected[0].label, "", defaultOutput, rule, expected[1].label, "", defaultOutput, rule,
	]);
});

test("uses only sanitized nonempty epic headers other than n/a in labels", async (t) => {
	const app = harness(t, []);
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	const cases = [
		[undefined, ""], ["", ""], [" \t ", ""], [" n/A \t", ""],
		[" Launch Ready \t", "[Launch Ready] "], ["Orphan group", "[Orphan group] "],
		["\x1b[31mLaunch\x1b[0m\tReady\x07", "[Launch Ready] "],
	];
	const expected = cases.map(([epic, prefix], index) => {
		const id = String(index + 1).padStart(8, "0");
		writeFileSync(join(todo, `${id}-example.md`),
			`description: Example\r\ntype: chore\r\n${epic === undefined ? "" : `epic: ${epic}\r\n`}---\r\nepic: Body only\r\n`);
		return { id, label: `${id} | ${typeColumn("chore")} | ${prefix}Example` };
	});
	const picker = await app.origin.pick();
	for (const ticket of expected) assert.ok(picker.lines().some((line) => line.endsWith(ticket.label)));
	await picker.close("escape");

	app.moveTicket(expected[0].id, "1-todo", "3-done");
	app.moveTicket(expected[4].id, "1-todo", "2-active");
	assert.deepEqual(await resolveTicketIds(app.origin.ctx.cwd, expected.map(({ id }) => id)), expected);
});

test("resolves explicit ticket prefixes across statuses in argument order", async (t) => {
	const [firstId, secondId] = ["12345678", "87654321"];
	const app = harness(t, [firstId, secondId]);
	app.moveTicket(firstId, "1-todo", "3-done");

	assert.deepEqual(await resolveTicketIds(app.origin.ctx.cwd, [secondId.slice(0, 4), firstId]), [
		{ id: secondId, label: label(secondId) },
		{ id: firstId, label: label(firstId) },
	]);
});

test("rejects ambiguous explicit ticket IDs", async (t) => {
	const app = harness(t);
	await app.origin.runTickets(["0000000"]);

	assert.equal(app.sessions.length, 1);
	assert.deepEqual(app.notifications, [["ambiguous ticket '0000000'", "error"]]);
});

test("runs explicit ticket IDs in argument order with the currently selected model", async (t) => {
	const defaultModel = { provider: "test", id: "default" };
	const selectedModel = { provider: "test", id: "selected" };
	const changedModel = { provider: "test", id: "changed" };
	const app = harness(t, [a, b], {
		defaultModel,
		selectedModel,
		models: [defaultModel, selectedModel, changedModel],
	});
	await app.origin.runTickets([b, a]);

	const first = await app.origin.switched;
	assert.equal(first.title, label(b));
	assert.deepEqual(first.model(), selectedModel);
	first.selectModel(changedModel);
	await first.finish();

	const second = await first.switched;
	assert.equal(second.title, label(a));
	assert.deepEqual(second.model(), changedModel);
	await second.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, [`complete ticket ${b}`, `complete ticket ${a}`]);
	assert.deepEqual(app.promptModels, [selectedModel, changedModel]);
});

test("renders styled ticket headers, borders, and final assistant text in run order", async (t) => {
	const app = harness(t, [a, b]);
	await app.origin.runTickets([b, a]);

	const first = await app.origin.switched;
	first.appendAssistant([{ type: "text", text: "I will inspect the files." }], "toolUse");
	await first.finish({ content: [
		{ type: "thinking", thinking: "Private reasoning" },
		{ type: "text", text: "Updated the files.\r\n\r\n\x1b[32mTests passed.\x1b[0m" },
		{ type: "text", text: "---\nCommitted the changes." },
	] });
	const second = await first.switched;
	await second.finish({ content: [{ type: "text", text: "Updated the docs. 日本語" }] });
	await first.runFinished;

	const summary = app.current();
	assert.equal(summary.title, "Ticket run summary");
	const lines = summary.renderCustomEntries();
	assert.deepEqual(plainLines(lines), [
		"Total time:", rule, label(b), "", "Updated the files.", "", "Tests passed.", "---", "Committed the changes.",
		rule, label(a), "", "Updated the docs. 日本語", rule,
	]);
	assert.equal(lines[1], summaryTheme.fg("borderAccent", rule));
	assert.ok(lines[2].includes(summaryTheme.style(b, { fg: parseColor("#ff8ac9"), bold: true })
		+ summaryTheme.style(` | ${typeColumn("chore")} | Test ticket ${b}`, { fg: parseColor("#ffffff") })));
	assert.ok(lines[6].includes("\x1b[38;2;168;168;168mTests passed."));

	const light = summary.renderCustomEntries(80, testTheme("light"));
	assert.ok(light[2].includes(`\x1b[38;2;51;51;51m | ${typeColumn("chore")} | Test ticket `));
	assert.ok(light[6].includes("\x1b[38;2;94;94;94mTests passed."));

	const narrow = summary.renderCustomEntries(12);
	assert.ok(narrow.every((line) => visibleWidth(line) <= 12));
	assert.ok(plainLines(narrow).includes("日本語"));
	assert.equal(plainLines(narrow).filter((line) => line === "─".repeat(12)).length, 3);
	assert.deepEqual(app.prompts, [`complete ticket ${b}`, `complete ticket ${a}`]);
});

test("shows how long each ticket took and the total time at the top of the summary", async (t) => {
	const app = harness(t);
	const results = [
		{ id: a, label: label(a), output: defaultOutput, durationSeconds: 3661 },
		{ id: b, label: label(b), output: defaultOutput, durationSeconds: 90061 },
		// Summaries saved before timings existed still render.
		{ id: c, label: label(c), output: defaultOutput },
	];
	await app.origin.ctx.newSession({
		setup: (session) => session.appendCustomEntry("tickets-commands.summary", results),
	});

	const lines = app.current().renderCustomEntries();
	const plain = lines.map((line) => stripVTControlCharacters(line));
	assert.equal(plain[0].trim(), "Total time: 26 hours 2 minutes 2 seconds");
	assert.ok(lines[0].includes(summaryTheme.style("Total time: 26 hours 2 minutes 2 seconds", { fg: parseColor("#a8a8a8") })));
	for (const duration of ["1 hour 1 minute 1 second", "25 hours 1 minute 1 second", "0 hours 0 minutes 0 seconds"]) {
		assert.equal(plain.filter((line) => line.trimEnd().endsWith(duration)).length, 1, duration);
	}
	assert.ok(lines.filter((line) => line !== "").every((line) => visibleWidth(line) === 80));
	assert.deepEqual(plainLines(lines), [
		"Total time:", rule, label(a), "", defaultOutput, rule, label(b), "", defaultOutput, rule,
		label(c), "", defaultOutput, rule,
	]);
});

test("still shows the summary when the final reply has no text", async (t) => {
	const app = harness(t, [a]);
	await app.origin.runTickets([a]);
	const first = await app.origin.switched;
	await first.finish({ content: [{ type: "thinking", thinking: "Private reasoning" }] });
	await first.runFinished;

	assert.deepEqual(plainLines(app.current().renderCustomEntries()), ["Total time:", rule, label(a), "", "(No final assistant text.)", rule]);
});

test("can still display a saved plain-text summary", async (t) => {
	const app = harness(t);
	const legacy = `---\n${label(a)}\n\n${defaultOutput}\n---`;
	await app.origin.ctx.newSession({
		setup: (session) => session.appendCustomEntry("tickets-commands.summary", legacy),
	});
	assert.deepEqual(plainLines(app.current().renderCustomEntries()), legacy.split("\n"));
});

test("persists each ticket run as a named, resumable session", async (t) => {
	const app = harness(t, [a, b]);
	await app.origin.runTickets([b, a]);

	const first = await app.origin.switched;
	await first.finish();
	const second = await first.switched;
	await second.finish();
	await first.runFinished;

	const sessions = await SessionManager.list(app.origin.ctx.cwd, app.sessionDirectory);
	assert.deepEqual(
		sessions
			.map(({ name, firstMessage }) => ({ name, firstMessage }))
			.sort((left, right) => left.name.localeCompare(right.name)),
		[
			{ name: label(a), firstMessage: `complete ticket ${a}` },
			{ name: label(b), firstMessage: `complete ticket ${b}` },
		],
	);
});

test("parses the tickets startup command after Pi options", () => {
	assert.deepEqual(parseTicketInvocation(["--model", "test/default", "tickets", a, b]), [a, b]);
	assert.deepEqual(parseTicketInvocation(["--", "tickets", a]), [a]);
	assert.deepEqual(parseTicketInvocation(["tickets"]), []);
	assert.equal(parseTicketInvocation(["review", "tickets", a]), undefined);
});

test("bare pi tickets opens the ticket picker instead of rejecting extension load", async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pi-tickets-startup-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const todo = join(cwd, ".tickets", "1-todo");
	mkdirSync(todo, { recursive: true });
	writeFileSync(join(todo, `${a}-example.md`), "description: Startup picker test\n---\n");

	const oldArgv = process.argv;
	const oldStdin = Object.getOwnPropertyDescriptor(process, "stdin");
	const oldStdout = Object.getOwnPropertyDescriptor(process, "stdout");
	const seenKey = Symbol.for("pi-tickets.startup-invocation-seen");
	const startupKey = Symbol.for("pi-tickets.startup-run");
	const oldSeen = globalThis[seenKey];
	const oldStartup = globalThis[startupKey];
	const listeners = new Map();
	const sends = [];
	let command;
	let pickerOpened = false;

	try {
		process.argv = ["node", "pi", "tickets"];
		Object.defineProperty(process, "stdin", { configurable: true, value: { isTTY: true } });
		Object.defineProperty(process, "stdout", { configurable: true, value: { isTTY: true } });
		globalThis[seenKey] = undefined;
		globalThis[startupKey] = undefined;

		await ticketsCommands({
			on: (event, callback) => listeners.set(event, callback),
			registerEntryRenderer() {},
			registerCommand: (_name, options) => { command = options.handler; },
			sendUserMessage: (...args) => sends.push(args),
			setModel: async () => true,
		});
		assert.deepEqual(listeners.get("input")({ text: "tickets" }), { action: "handled" });
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.deepEqual(sends, [["/tickets", { expandPromptTemplates: true }]]);

		await command("", {
			mode: "tui",
			cwd,
			isIdle: () => true,
			sessionManager: { getSessionId: () => "bare-startup-test" },
			ui: {
				notify() {},
				custom: async () => { pickerOpened = true; return undefined; },
			},
		});
		assert.equal(pickerOpened, true);
	} finally {
		process.argv = oldArgv;
		Object.defineProperty(process, "stdin", oldStdin);
		Object.defineProperty(process, "stdout", oldStdout);
		if (oldSeen === undefined) delete globalThis[seenKey];
		else globalThis[seenKey] = oldSeen;
		if (oldStartup === undefined) delete globalThis[startupKey];
		else globalThis[startupKey] = oldStartup;
	}
});

test("uses the model selected immediately before each queued ticket starts", async (t) => {
	const defaultModel = { provider: "test", id: "default" };
	const selectedModel = { provider: "test", id: "selected" };
	const changedModel = { provider: "test", id: "changed" };
	const app = harness(t, [a, b], {
		defaultModel,
		selectedModel,
		models: [defaultModel, selectedModel, changedModel],
	});
	void app.origin.ctx.sendUserMessage("Unrelated turn");
	const picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	await picker.close();

	// The model can change after queueing and before the runner starts the first ticket.
	app.origin.selectModel(changedModel);
	await app.origin.finish();
	const first = await app.origin.switched;
	assert.deepEqual(first.model(), changedModel);
	first.selectModel(selectedModel);
	await first.finish();

	const second = await first.switched;
	assert.deepEqual(second.model(), selectedModel);
	await second.finish();
	await first.runFinished;
	assert.deepEqual(app.promptModels, [selectedModel, changedModel, selectedModel]);
});

test("uses the default model when no model is selected", async (t) => {
	const defaultModel = { provider: "test", id: "default" };
	const app = harness(t, [a], { defaultModel, selectedModel: undefined });
	const picker = await app.origin.pick();
	picker.toggle(a);
	await picker.close();

	const ticketSession = await app.origin.switched;
	assert.deepEqual(ticketSession.model(), defaultModel);
	await ticketSession.finish();
	await ticketSession.runFinished;
	assert.deepEqual(app.promptModels, [defaultModel]);
});

test("rounds file creation timestamps to the nearest millisecond", () => {
	assert.equal(roundCreationTimeMs(1234.499), 1234);
	assert.equal(roundCreationTimeMs(1234.5), 1235);
	assert.equal(roundCreationTimeMs(1234.999), 1235);
});

test("shows all todo tickets in newest-first order across picker pages", async (t) => {
	const ids = Array.from({ length: 11 }, (_, index) => String(index + 1).padStart(8, "0"));
	const app = harness(t, ids);
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	const ordered = ids.map((id) => {
		const { birthtimeMs, mtimeMs } = statSync(join(todo, `${id}-example.md`));
		return { id, time: Math.round(birthtimeMs || mtimeMs) };
	}).sort((x, y) => y.time - x.time || x.id.localeCompare(y.id)).map(({ id }) => id);

	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids(), ordered.slice(0, 10));
	picker.press("end");
	assert.deepEqual(picker.ids(), ordered.slice(-10));
	await picker.close("escape");
	assert.equal(app.sessions.length, 1);
});

test("shows active tickets with todo tickets and runs them from the picker", async (t) => {
	const app = harness(t, [a, b, c]);
	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids().sort(), [a, b, c]);
	await picker.close("escape");

	// Active tickets stay visible like todo tickets; only done tickets are hidden.
	app.moveTicket(a, "1-todo", "2-active");
	app.moveTicket(b, "1-todo", "3-done");
	const reopened = await app.origin.pick();
	assert.deepEqual(reopened.ids().sort(), [a, c]);
	reopened.toggle(a);
	await reopened.close();

	const first = await app.origin.switched;
	assert.equal(first.title, label(a));
	await first.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, [`complete ticket ${a}`]);
});

test("the default view pages only epics and standalone tickets, not epic children", async (t) => {
	const roots = Array.from({ length: 12 }, (_, index) => (index + 100).toString(16).padStart(8, "0"));
	const app = harness(t, []);
	app.addTicket(roots[0], "example", "Launch epic", { type: "epic", epic: "Launch" });
	for (const id of roots.slice(1)) app.addTicket(id);
	// Keep a ticket reachable when its epic has no entry in the picker.
	app.addTicket(roots[1], "example", "Orphan ticket", { epic: "Missing epic" });
	for (const id of [b, c]) app.addTicket(id, "example", undefined, { epic: "Launch" });
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	const ordered = roots.map((id) => {
		const { birthtimeMs, mtimeMs } = statSync(join(todo, `${id}-example.md`));
		return { id, time: Math.round(birthtimeMs || mtimeMs) };
	}).sort((x, y) => y.time - x.time || x.id.localeCompare(y.id)).map(({ id }) => id);

	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids(), ordered.slice(0, 10));
	assert.match(picker.lines()[0], /\(1\/12\)/);
	assert.equal(picker.lines().at(-1), "2 tickets hidden below");
	picker.press("end");
	assert.deepEqual(picker.ids(), ordered.slice(-10));
	assert.equal(picker.lines().at(-1), "0 tickets hidden below");
	picker.highlight(roots[0]);
	const root = picker.lines();
	picker.press("enter");
	assert.deepEqual(picker.ids().sort(), [b, c]);
	picker.press("escape");
	assert.deepEqual(picker.lines(), root);
	await picker.close("escape");
});

for (const activation of ["enter", "space"]) {
	test(`${activation} opens an epic and Escape restores the root view and selection`, async (t) => {
		const app = harness(t);
		app.addTicket(a, "example", "Launch the site", { type: "epic", epic: "Launch Ready" });
		app.addTicket(b, "example", "Build the site", { type: "feature", epic: " Launch Ready \t" });
		app.addTicket(d, "example", "Another epic", { type: "epic", epic: "Launch Ready" });
		const picker = await app.origin.pick();
		assert.deepEqual(picker.ids().sort(), [a, c, d]);
		picker.toggle(c);
		picker.highlight(a);
		const root = picker.lines();
		picker.press(activation);
		assert.match(picker.lines()[0], /Tickets › Launch Ready \(1\/1\) · 1 selected/);
		assert.deepEqual(picker.ids(), [b]);
		assert.deepEqual(picker.selected(), []);
		assert.ok(picker.lines().some((line) => line.includes("Esc back")));
		picker.press("space");
		assert.deepEqual(picker.selected(), [b]);
		picker.press("escape");
		assert.deepEqual(picker.ids().sort(), [a, c, d]);
		assert.deepEqual(picker.selected(), [c]);
		assert.match(picker.lines()[0], /· 2 selected/);
		assert.ok(picker.lines().some((line) => line.startsWith(`> [ ] ${a}`)));
		picker.press(activation);
		picker.toggle(b);
		picker.press("escape");
		assert.deepEqual(picker.lines(), root);
		await picker.close("escape");
		assert.deepEqual(app.prompts, []);
		assert.equal(app.sessions.length, 1);
	});
}

test("epic children use their own newest-first scroll view even when older children are queued first", async (t) => {
	const ids = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(8, "0"));
	const epicId = "eeeeeeee";
	const app = harness(t, [], { rows: 15 });
	app.addTicket(epicId, "example", "Plan the launch", { type: "epic", epic: "Launch" });
	for (const id of ids) app.addTicket(id, "example", "Launch task", { epic: "Launch" });
	const standalone = Array.from({ length: 8 }, (_, index) => (index + 100).toString(16).padStart(8, "0"));
	for (const id of standalone) app.addTicket(id);
	const todo = join(app.origin.ctx.cwd, ".tickets", "1-todo");
	const ordered = ids.map((id) => {
		const { birthtimeMs, mtimeMs } = statSync(join(todo, `${id}-example.md`));
		return { id, time: Math.round(birthtimeMs || mtimeMs) };
	}).sort((x, y) => y.time - x.time || x.id.localeCompare(y.id)).map(({ id }) => id);

	void app.origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await app.origin.pick();
	assert.ok(picker.ids().every((id) => !ids.includes(id)));
	picker.toggle(epicId);
	picker.toggle(ordered.at(-1));
	picker.toggle(ordered.at(-2));
	await picker.close();
	picker = await app.origin.pick();
	assert.ok(picker.ids().every((id) => !ids.includes(id)));
	assert.deepEqual(picker.selected(), []);
	assert.match(picker.lines()[0], /\/9\) · 2 selected/);
	picker.highlight(epicId);
	const root = picker.lines();
	picker.press("enter");
	assert.deepEqual(picker.ids(), ordered.slice(0, 6));
	assert.equal(picker.lines().at(-1), "6 tickets hidden below");
	picker.press("end");
	assert.deepEqual(picker.ids(), ordered.slice(-6));
	assert.equal(picker.lines().at(-1), "0 tickets hidden below");
	assert.deepEqual(picker.selected(), [ordered.at(-1), ordered.at(-2)]);
	picker.press("pageUp");
	assert.match(picker.lines()[0], /\(6\/12\)/);
	picker.press("pageDown");
	assert.match(picker.lines()[0], /\(12\/12\)/);
	picker.press("home");
	const visited = new Set();
	for (let i = 0; i < ids.length; i++) {
		picker.ids().forEach((id) => visited.add(id));
		picker.press("down");
	}
	assert.deepEqual([...visited], ordered);
	assert.ok(picker.lines(18).every((line) => visibleWidth(line) <= 18));
	assert.ok(picker.lines().length <= 9);
	picker.press("escape");
	assert.deepEqual(picker.lines(), root);
	await picker.close("escape");
	await app.origin.finish({ aborted: true });
});

test("keeps one run order across epic views and runs only the selected children and normal tickets", async (t) => {
	const [otherEpic, otherChild] = ["00000005", "00000006"];
	const app = harness(t, []);
	app.addTicket(a, "example", "First epic", { type: "epic", epic: "First" });
	app.addTicket(b, "example", undefined, { epic: "First" });
	app.addTicket(c, "example", undefined, { epic: "First" });
	app.addTicket(d);
	app.addTicket(otherEpic, "example", "Second epic", { type: "epic", epic: "Second" });
	app.addTicket(otherChild, "example", undefined, { epic: "Second" });
	const picker = await app.origin.pick();
	picker.toggle(d);
	picker.toggle(a);
	picker.toggle(c);
	picker.toggle(b);
	picker.press("escape");
	picker.toggle(otherEpic);
	picker.toggle(otherChild);
	picker.press("escape");
	assert.deepEqual(picker.ids().sort(), [a, d, otherEpic]);
	assert.deepEqual(picker.selected(), [d]);
	assert.match(picker.lines()[0], /· 4 selected/);
	picker.toggle(a);
	assert.deepEqual(picker.selected(), [c, b]);
	picker.toggle(c);
	picker.press("escape");
	assert.deepEqual(picker.selected(), [d]);
	assert.match(picker.lines()[0], /· 3 selected/);
	picker.toggle(a);
	picker.toggle(c);
	await picker.close();

	let previous = app.origin;
	let first;
	for (const id of [d, b, otherChild, c]) {
		const session = await previous.switched;
		first ??= session;
		assert.ok(session.title.startsWith(`${id} |`));
		await session.finish();
		previous = session;
	}
	await first.runFinished;
	assert.deepEqual(app.prompts, [d, b, otherChild, c].map((id) => `complete ticket ${id}`));
});

test("Enter on an unselected child runs the child instead of its epic", async (t) => {
	const app = harness(t, []);
	app.addTicket(a, "example", "Launch epic", { type: "epic", epic: "Launch" });
	app.addTicket(b, "example", undefined, { epic: "Launch" });
	const picker = await app.origin.pick();
	picker.highlight(a);
	picker.press("enter");
	await picker.close();
	const first = await app.origin.switched;
	assert.ok(first.title.startsWith(`${b} |`));
	await first.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, [`complete ticket ${b}`]);
});

test("can clear an existing queue from an epic child view", async (t) => {
	const app = harness(t, []);
	app.addTicket(a, "example", "Launch epic", { type: "epic", epic: "Launch" });
	for (const id of [b, c]) app.addTicket(id, "example", undefined, { epic: "Launch" });
	void app.origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	picker.toggle(c);
	await picker.close();
	picker = await app.origin.pick();
	picker.toggle(a);
	assert.deepEqual(picker.selected(), [b, c]);
	picker.toggle(b);
	picker.toggle(c);
	await picker.close();
	picker = await app.origin.pick();
	assert.deepEqual(picker.selected(), []);
	await picker.close("escape");
	await app.origin.finish();
	assert.deepEqual(app.prompts, ["Ordinary turn"]);
});

for (const epic of ["Empty", " n/A \t", undefined, " \t"]) {
	test(`an empty epic view handles navigation without selecting unrelated tickets (${JSON.stringify(epic)})`, async (t) => {
		const app = harness(t, []);
		app.addTicket(a, "example", "Empty epic", { type: "epic", epic });
		app.addTicket(b, "example", undefined, { epic: epic === "Empty" ? "Other" : epic });
		const picker = await app.origin.pick();
		picker.highlight(a);
		const root = picker.lines();
		picker.press("enter");
		for (const key of ["space", "enter", "down", "up", "pageDown", "pageUp", "home", "end"]) {
			picker.press(key);
			assert.deepEqual(picker.ids(), []);
			assert.match(picker.lines()[0], /\(0\/0\) · 0 selected/);
			assert.ok(picker.lines().includes("No child tickets."));
			assert.equal(picker.lines().at(-1), "0 tickets hidden below");
		}
		picker.press("escape");
		assert.deepEqual(picker.lines(), root);
		await picker.close("escape");
		assert.deepEqual(app.prompts, []);
	});
}

test("edits a foreign turn's pending selection and waits for the picker to close", async (t) => {
	const app = harness(t);
	const { origin } = app;
	void origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await origin.pick();
	picker.toggle(c);
	picker.toggle(a);
	await picker.close();
	assert.equal(app.sessions.length, 1);

	picker = await origin.pick();
	assert.deepEqual(picker.selected(), [c, a]);
	picker.toggle(a);
	await picker.close("escape");
	picker = await origin.pick();
	assert.deepEqual(picker.selected(), [c, a]);
	picker.toggle(c);
	picker.toggle(b);
	await origin.finish();
	assert.equal(app.sessions.length, 1);
	await picker.close();

	const first = await origin.switched;
	assert.equal(first.title, label(a));
	await first.finish();
	const second = await first.switched;
	assert.equal(second.title, label(b));
	await second.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, ["Ordinary turn", `complete ticket ${a}`, `complete ticket ${b}`]);
	assert.deepEqual(app.summaries, [summaryResults(a, b)]);
});

test("saving an empty pending queue does not run the highlighted ticket", async (t) => {
	const app = harness(t);
	void app.origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await app.origin.pick();
	picker.toggle(a);
	await picker.close();
	picker = await app.origin.pick();
	assert.deepEqual(picker.selected(), [a]);
	picker.toggle(a);
	await picker.close();
	picker = await app.origin.pick();
	assert.deepEqual(picker.selected(), []);
	await picker.close();
	await app.origin.finish();
	assert.equal(app.sessions.length, 1);
});

test("edits a ticket session's remaining queue and excludes the current ticket", async (t) => {
	const app = harness(t);
	let picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	await picker.close();

	const first = await app.origin.switched;
	picker = await first.pick();
	assert.equal(picker.ids()[0], b);
	assert.deepEqual(picker.ids().sort(), [b, c, d]);
	assert.deepEqual(picker.selected(), [b]);
	picker.toggle(b);
	picker.toggle(d);
	picker.toggle(c);
	await first.finish();
	assert.equal(app.current(), first);
	await picker.close();

	const second = await first.switched;
	assert.equal(second.title, label(d));
	picker = await second.pick();
	assert.equal(picker.ids()[0], c);
	assert.deepEqual(picker.ids().sort(), [a, b, c]);
	assert.deepEqual(picker.selected(), [c]);
	picker.toggle(c);
	await picker.close();
	await second.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, [`complete ticket ${a}`, `complete ticket ${d}`]);
	assert.deepEqual(app.summaries, [summaryResults(a, d)]);
});

test("adds another ticket during a single-ticket run", async (t) => {
	const app = harness(t);
	let picker = await app.origin.pick();
	picker.toggle(a);
	await picker.close();
	const first = await app.origin.switched;
	picker = await first.pick();
	assert.deepEqual(picker.ids().sort(), [b, c, d]);
	assert.deepEqual(picker.selected(), []);
	picker.toggle(b);
	await picker.close();
	await first.finish();
	const second = await first.switched;
	assert.equal(second.title, label(b));
	await second.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, [`complete ticket ${a}`, `complete ticket ${b}`]);
});

test("reopening the picker removes completed tickets from the saved queue even on cancel", async (t) => {
	const app = harness(t);
	const { origin } = app;
	void origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await origin.pick();
	for (const id of [c, b, a]) picker.toggle(id);
	await picker.close();

	app.moveTicket(b, "1-todo", "3-done");
	app.moveTicket(c, "1-todo", "2-active");
	picker = await origin.pick();
	assert.deepEqual(picker.ids(), [c, a, d]);
	assert.deepEqual(picker.selected(), [c, a]);
	await picker.close("escape");

	// Moving the ticket back makes it available again, not queued.
	app.moveTicket(b, "3-done", "1-todo");
	picker = await origin.pick();
	assert.ok(picker.ids().includes(b));
	assert.deepEqual(picker.selected(), [c, a]);
	await picker.close("delete");
	await origin.finish({ aborted: true });
	assert.equal(app.sessions.length, 1);
});

test("the picker checks all done tickets, including boards with more than ten", async (t) => {
	const app = harness(t, []);
	for (let n = 1; n <= 11; n++) {
		const id = String(n).padStart(8, "0");
		app.addTicket(id);
		app.moveTicket(id, "1-todo", "3-done");
		app.addTicket(id, "duplicate");
	}
	await app.origin.pick({ empty: true });
	assert.deepEqual(app.notifications, [["No todo or active tickets.", "info"]]);
});

test("reopening the picker clears the saved queue when no tickets remain", async (t) => {
	const app = harness(t, [a]);
	const { origin } = app;
	void origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await origin.pick();
	await picker.close();

	app.moveTicket(a, "1-todo", "3-done");
	await origin.pick({ empty: true });
	assert.deepEqual(app.notifications, [["No todo or active tickets.", "info"]]);

	app.moveTicket(a, "3-done", "1-todo");
	picker = await origin.pick();
	assert.deepEqual(picker.selected(), []);
	await picker.close("escape");
	await origin.finish();
	assert.deepEqual(app.prompts, ["Ordinary turn"]);
});

test("the runner skips a ticket moved to done and keeps the remaining run order", async (t) => {
	const app = harness(t);
	const picker = await app.origin.pick();
	for (const id of [a, b, d, c]) picker.toggle(id);
	await picker.close();

	const first = await app.origin.switched;
	app.moveTicket(b, "1-todo", "3-done", "renamed-on-completion");
	app.moveTicket(d, "1-todo", "2-active");
	await first.finish();
	const second = await first.switched;
	assert.equal(second.title, label(d));
	await second.finish();
	const third = await second.switched;
	assert.equal(third.title, label(c));
	await third.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, [a, d, c].map((id) => `complete ticket ${id}`));
	assert.deepEqual(app.summaries, [summaryResults(a, d, c)]);
});

test("shows a one-ticket summary when every remaining ticket is already done", async (t) => {
	const app = harness(t, [a, b]);
	const picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	await picker.close();

	const first = await app.origin.switched;
	app.moveTicket(b, "1-todo", "3-done");
	await first.finish();
	await first.runFinished;
	assert.equal(app.current().title, "Ticket run summary");
	assert.deepEqual(app.summaries, [summaryResults(a)]);
	assert.deepEqual(app.prompts, [`complete ticket ${a}`]);
});

test("starts queued work after the unrelated turn is interrupted", async (t) => {
	const app = harness(t);
	void app.origin.ctx.sendUserMessage("Ordinary turn");
	const picker = await app.origin.pick();
	picker.toggle(a);
	await picker.close();
	await app.origin.finish({ aborted: true });

	const first = await app.origin.switched;
	assert.equal(first.title, label(a));
	await first.finish();
	await first.runFinished;
	assert.deepEqual(app.prompts, ["Ordinary turn", `complete ticket ${a}`]);
});

test("keeps an interrupted ticket and its remaining queue available for resuming", async (t) => {
	const app = harness(t);
	const picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	await picker.close();

	const first = await app.origin.switched;
	await first.finish({ aborted: true });
	await first.runFinished;

	const edit = await first.pick();
	assert.deepEqual(edit.selected(), [a, b]);
	await edit.close();
	const resumed = await first.switched;
	assert.equal(resumed.title, label(a));
	await resumed.finish();
	const second = await resumed.switched;
	assert.equal(second.title, label(b));
	await second.finish();
	await resumed.runFinished;
	assert.deepEqual(app.prompts, [`complete ticket ${a}`, `complete ticket ${a}`, `complete ticket ${b}`]);
});

test("Delete clears a paused ticket queue", async (t) => {
	const app = harness(t);
	const picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	await picker.close();

	const first = await app.origin.switched;
	await first.finish({ aborted: true });
	await first.runFinished;
	const edit = await first.pick();
	assert.deepEqual(edit.selected(), [a, b]);
	await edit.close("delete");
	assert.equal(app.sessions.length, 2);
	assert.deepEqual(app.prompts, [`complete ticket ${a}`]);
});

for (const outcome of [{ aborted: true }, { stopReason: "error" }]) {
	test(`does not advance after an unsuccessful ticket turn (${JSON.stringify(outcome)})`, async (t) => {
		const app = harness(t);
		const picker = await app.origin.pick();
		picker.toggle(a);
		picker.toggle(b);
		await picker.close();
		const first = await app.origin.switched;
		await first.finish(outcome);
		await first.runFinished;
		assert.deepEqual(app.prompts, [`complete ticket ${a}`]);
		assert.match(app.notifications[0]?.[0], /did not finish normally/);
		assert.equal(app.current(), first);
	});
}
