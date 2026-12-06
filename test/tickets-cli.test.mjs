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
	assert.match(listed.stdout, /^todo:\n  61ba3e9d \| Rename the example$/m);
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
	const listed = run("list");
	assert.equal(listed.status, 0, listed.stderr);
	assert.match(listed.stdout, /^todo:\n  -$/m);

	for (const id of ["61ba3e9d", "deadbeef"]) {
		const shown = run("show", id);
		assert.equal(shown.status, 1);
		assert.equal(shown.stderr, `fatal: ticket not found: ${id}\n`);
	}
});

test("show reports duplicate IDs across statuses", (t) => {
	const { write, run } = board(t);
	write("1-todo", "61ba3e9d-rename-ticket-files.md", "Rename the tickets");
	write("3-done", "61ba3e9d-retire-old-filenames.md", "Retire old filenames");
	const duplicate = run("show", "61ba3e9d");
	assert.equal(duplicate.status, 1);
	assert.match(duplicate.stderr, /multiple tickets have ID: 61ba3e9d/);
});
