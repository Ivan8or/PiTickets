import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { getKeybindings } from "@earendil-works/pi-tui";
import ticketsCommands from "../extensions/tickets-commands.ts";

const [a, b, c, d] = ["00000001", "00000002", "00000003", "00000004"];
const label = (id) => `${id} | Test ticket ${id}`;
const keys = { down: "\x1b[B", home: "\x1b[H", space: " ", enter: "\r", escape: "\x1b" };
let nextSessionId = 0;

function harness({
	cwd = process.cwd(),
	exec = async () => ({ code: 0, stdout: ["todo:", ...[a, b, c, d].map((id) => `  ${label(id)}`), ""].join("\n") }),
} = {}) {
	const sessions = [];
	const prompts = [];
	const notifications = [];
	const summaries = [];
	let current;

	function openSession() {
		const id = `test-session-${++nextSessionId}`;
		const hooks = new Map();
		let command, pickerReady, turn, reply;
		let closed = false;
		const ctx = {
			mode: "tui",
			cwd,
			isIdle: () => !turn,
			waitForIdle: async () => { await turn?.promise; },
			sessionManager: {
				getSessionId: () => id,
				getBranch: () => reply ? [{ type: "message", message: { role: "assistant", stopReason: reply } }] : [],
			},
			ui: {
				notify: (text, type) => notifications.push([text, type]),
				custom: (factory) => new Promise((done) => pickerReady.resolve(factory(
					{ terminal: { rows: 24 }, requestRender() {} }, { fg: (_color, line) => line }, getKeybindings(), done,
				))),
			},
			async newSession({ setup, withSession }) {
				assert.equal(closed, false, "Do not switch from a closed session");
				assert.equal(turn, undefined, "Do not switch during a turn");
				await hooks.get("session_shutdown")({}, ctx);
				closed = true;
				const session = openSession();
				await setup({
					appendSessionInfo: (title) => { session.title = title; },
					appendCustomEntry: (_type, summary) => summaries.push(summary),
				});
				await withSession?.(session.ctx);
				return { cancelled: false };
			},
			sendUserMessage(prompt) {
				assert.equal(turn, undefined);
				prompts.push(prompt);
				turn = Promise.withResolvers();
				return turn.promise;
			},
		};
		ticketsCommands({
			on: (event, callback) => hooks.set(event, callback),
			registerEntryRenderer() {},
			registerCommand: (_name, { handler }) => { command = handler; },
			exec,
		});
		current = {
			ctx,
			async finish({ aborted = false, stopReason = "stop" } = {}) {
				assert.ok(turn, "There must be a turn to finish");
				reply = stopReason;
				await hooks.get("agent_settled")({ aborted }, ctx);
				const settled = turn;
				turn = undefined;
				settled.resolve();
				await setImmediate();
			},
			async pick() {
				pickerReady = Promise.withResolvers();
				const handled = command("", ctx);
				const component = await Promise.race([pickerReady.promise, handled]);
				assert.ok(component, "Expected /tickets to open a picker");
				const press = (key) => component.handleInput(keys[key]);
				const rows = () => component.render(80).flatMap((line) => {
					const row = /^[> ] \[([\d ]+)\] ([\da-f]{8}) \|/i.exec(line);
					return row ? [{ id: row[2], order: Number(row[1]) }] : [];
				});
				return {
					ids: () => rows().map(({ id }) => id),
					selected: () => rows().filter(({ order }) => order).sort((x, y) => x.order - y.order).map(({ id }) => id),
					toggle(id) {
						const index = rows().findIndex((row) => row.id === id);
						assert.notEqual(index, -1);
						press("home");
						for (let i = 0; i < index; i++) press("down");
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

	return { origin: openSession(), sessions, prompts, notifications, summaries, current: () => current };
}

test("runs a ticket using the ID from an ID-first filename on disk", async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pi-tickets-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const todo = join(cwd, ".tickets", "1-todo");
	mkdirSync(todo, { recursive: true });
	const id = "Ab12cD34";
	writeFileSync(join(todo, `${id}-rename-example-to-deadbeef.md`), "description: Rename the example\n---\n");
	const app = harness({
		cwd,
		async exec(file, args, options) {
			const { status, stdout, stderr } = spawnSync(file, args, { ...options, encoding: "utf8" });
			return { code: status, stdout, stderr };
		},
	});

	const picker = await app.origin.pick();
	assert.deepEqual(picker.ids(), [id]);
	await picker.close();
	assert.equal(app.current().title, `${id} | Rename the example`);
	assert.deepEqual(app.prompts, [`complete ticket ${id}`]);
	await app.current().finish();
});

test("edits a foreign turn's pending selection and waits for the picker to close", async () => {
	const app = harness();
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

	assert.equal(app.current().title, label(a));
	await app.current().finish();
	assert.equal(app.current().title, label(b));
	await app.current().finish();
	assert.deepEqual(app.prompts, ["Ordinary turn", `complete ticket ${a}`, `complete ticket ${b}`]);
	assert.deepEqual(app.summaries, [`- ${label(a)} — completed\n- ${label(b)} — completed`]);
});

test("saving an empty pending queue does not run the highlighted ticket", async () => {
	const app = harness();
	void app.origin.ctx.sendUserMessage("Ordinary turn");
	let picker = await app.origin.pick();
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

test("edits a ticket session's remaining queue and excludes the current ticket", async () => {
	const app = harness();
	let picker = await app.origin.pick();
	picker.toggle(a);
	picker.toggle(b);
	await picker.close();

	const first = app.current();
	picker = await first.pick();
	assert.deepEqual(picker.ids(), [b, c, d]);
	assert.deepEqual(picker.selected(), [b]);
	picker.toggle(b);
	picker.toggle(d);
	picker.toggle(c);
	await first.finish();
	assert.equal(app.current(), first);
	await picker.close();

	const second = app.current();
	assert.equal(second.title, label(d));
	picker = await second.pick();
	assert.deepEqual(picker.ids(), [c, a, b]);
	assert.deepEqual(picker.selected(), [c]);
	picker.toggle(c);
	await picker.close();
	await second.finish();
	assert.deepEqual(app.prompts, [`complete ticket ${a}`, `complete ticket ${d}`]);
	assert.deepEqual(app.summaries, [`- ${label(a)} — completed\n- ${label(d)} — completed`]);
});

test("adds another ticket during a single-ticket run", async () => {
	const app = harness();
	let picker = await app.origin.pick();
	await picker.close();
	const first = app.current();
	picker = await first.pick();
	assert.deepEqual(picker.ids(), [b, c, d]);
	assert.deepEqual(picker.selected(), []);
	picker.toggle(b);
	await picker.close();
	await first.finish();
	assert.equal(app.current().title, label(b));
	await app.current().finish();
	assert.deepEqual(app.prompts, [`complete ticket ${a}`, `complete ticket ${b}`]);
});

test("does not start queued work if the foreign turn is interrupted", async () => {
	const app = harness();
	void app.origin.ctx.sendUserMessage("Ordinary turn");
	const picker = await app.origin.pick();
	await picker.close();
	await app.origin.finish({ aborted: true });
	assert.equal(app.sessions.length, 1);
});

for (const outcome of [{ aborted: true }, { stopReason: "error" }]) {
	test(`does not advance after an unsuccessful ticket turn (${JSON.stringify(outcome)})`, async () => {
		const app = harness();
		const picker = await app.origin.pick();
		picker.toggle(a);
		picker.toggle(b);
		await picker.close();
		await app.current().finish(outcome);
		assert.deepEqual(app.prompts, [`complete ticket ${a}`]);
		assert.match(app.notifications[0]?.[0], /did not finish normally/);
	});
}
