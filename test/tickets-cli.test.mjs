import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cli = fileURLToPath(new URL("../bin/tickets", import.meta.url));

function board(t) {
	const cwd = mkdtempSync(join(tmpdir(), "pi-tickets-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	return {
		write(status, filename, description) {
			const dir = join(cwd, ".tickets", status);
			mkdirSync(dir, { recursive: true });
			const content = `description: ${description}\ntype: chore\nparent: n/a\n---\n`;
			writeFileSync(join(dir, filename), content);
			return content;
		},
		run: (...args) => spawnSync("sh", [cli, ...args], { cwd, encoding: "utf8" }),
	};
}

test("list and show use the leading ID, not a hex word in the title", (t) => {
	const { write, run } = board(t);
	const content = write("1-todo", "61ba3e9d-rename-example-to-deadbeef.md", "Rename the example");
	write("1-todo", "project-notes-deadbeef.md", "Project notes");
	const listed = run("list");
	assert.equal(listed.status, 0, listed.stderr);
	assert.match(listed.stdout, /^todo \(1\):\n  61ba3e9d \| Rename the example$/m);
	assert.doesNotMatch(listed.stdout, /Project notes/);

	const shown = run("show", "61ba3e9d");
	assert.equal(shown.status, 0, shown.stderr);
	assert.equal(shown.stdout, content);

	const missing = run("show", "deadbeef");
	assert.equal(missing.status, 1);
	assert.match(missing.stderr, /ticket not found: deadbeef/);

	const other = write("2-active", "deadbeef-add-second-example.md", "Add a second example");
	const found = run("show", "deadbeef");
	assert.equal(found.status, 0, found.stderr);
	assert.equal(found.stdout, other);
});

test("list and show ignore filenames without a leading ID and title", (t) => {
	const { write, run } = board(t);
	write("1-todo", "2-rename-ticket-files-61ba3e9d.md", "Legacy ticket");
	write("1-todo", "deadbeef-.md", "Ticket without a title");
	write("1-todo", "deadbee-short-id.md", "Ticket with a short ID");
	write("1-todo", "deadbeeg-not-hex.md", "Ticket with a non-hex ID");
	const listed = run("list");
	assert.equal(listed.status, 0, listed.stderr);
	assert.match(listed.stdout, /^todo \(0\):\n  -$/m);

	for (const id of ["61ba3e9d", "deadbeef", "dead"]) {
		const shown = run("show", id);
		assert.equal(shown.status, 1);
		assert.equal(shown.stderr, `fatal: ticket not found: ${id}\n`);
	}
});

test("list shows the ten newest tickets per status unless --all is given", (t) => {
	const { write, run } = board(t);
	const statuses = [["3-done", 20], ["1-todo", 11], ["2-active", 12]];
	for (const [status, count] of statuses) {
		for (let n = 1; n <= count; n++) {
			const id = `${status[0]}${String(n).padStart(7, "0")}`;
			write(status, `${id}-example.md`, `Ticket ${n}`);
		}
	}

	const full = run("list", "--all");
	assert.equal(full.status, 0, full.stderr);
	const sections = full.stdout.trimEnd().split(/\n(?=\w+ \(\d+\):\n)/);
	assert.equal(sections.length, statuses.length);
	const expected = sections.map((section, index) => {
		const [status, count] = statuses[index];
		const [heading, ...rows] = section.split("\n");
		assert.equal(heading, `${status.slice(2)} (${count}):`);
		assert.equal(rows.length, count);
		assert.ok(rows.every((row) => row.startsWith(`  ${status[0]}`)));
		return [heading, ...rows.slice(0, 10), `  (and ${count - 10} more)`, ""].join("\n");
	});

	const listed = run("list");
	assert.equal(listed.status, 0, listed.stderr);
	assert.equal(listed.stdout, expected.join(""));
});

test("list counts only matching done tickets toward the limit", (t) => {
	const { write, run } = board(t);
	for (let n = 1; n <= 11; n++) {
		const id = String(n).padStart(8, "0");
		write("3-done", `${id}-example.md`, `Match ${n}`);
	}
	write("3-done", "ffffffff-other.md", "Different description");
	write("3-done", "notes.md", "Match 1");

	const exactlyTen = run("list", "^match ([1-9]|10)$");
	assert.equal(exactlyTen.status, 0, exactlyTen.stderr);
	assert.equal((exactlyTen.stdout.match(/^  \d{8} \| Match /gm) ?? []).length, 10);
	assert.doesNotMatch(exactlyTen.stdout, /\(and /);

	const eleven = run("list", "^match ");
	assert.equal(eleven.status, 0, eleven.stderr);
	assert.equal((eleven.stdout.match(/^  \d{8} \| Match /gm) ?? []).length, 10);
	assert.match(eleven.stdout, /\n  \(and 1 more\)\ntodo \(0\):\n/);
	assert.match(eleven.stdout, /^done \(11\):$/m);
	assert.doesNotMatch(eleven.stdout, /Different description/);
});

test("show resolves unique ID prefixes and rejects ambiguous ones across statuses", (t) => {
	const { write, run } = board(t);
	const content = write("3-done", "61ba3e9d-first-example.md", "First example");
	for (const prefix of ["6", "61ba3e9"]) {
		const shown = run("show", prefix);
		assert.equal(shown.status, 0, shown.stderr);
		assert.equal(shown.stdout, content);
	}

	const other = write("2-active", "61be0000-second-example.md", "Second example");
	const ambiguous = run("show", "61b");
	assert.equal(ambiguous.status, 1);
	assert.equal(ambiguous.stdout, "");
	assert.equal(ambiguous.stderr, "ambiguous ticket '61b'\n");

	const shown = run("show", "61be");
	assert.equal(shown.status, 0, shown.stderr);
	assert.equal(shown.stdout, other);
});

test("show rejects invalid ID prefixes", (t) => {
	const { write, run } = board(t);
	write("1-todo", "61ba3e9d-example.md", "Example ticket");
	for (const prefix of ["", "61*", "61ba3e9d0"]) {
		const shown = run("show", prefix);
		assert.equal(shown.status, 2);
		assert.match(shown.stderr, /^Usage:/);
	}
});

test("show treats duplicate full IDs as ambiguous", (t) => {
	const { write, run } = board(t);
	write("1-todo", "61ba3e9d-rename-ticket-files.md", "Rename the tickets");
	write("3-done", "61ba3e9d-retire-old-filenames.md", "Retire old filenames");
	const duplicate = run("show", "61ba3e9d");
	assert.equal(duplicate.status, 1);
	assert.equal(duplicate.stderr, "ambiguous ticket '61ba3e9d'\n");
});
