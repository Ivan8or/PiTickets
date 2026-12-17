import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cli = fileURLToPath(new URL("../bin/tickets", import.meta.url));
const column = (value) => value.padEnd(8);

function board(t, env = process.env) {
	const cwd = mkdtempSync(join(tmpdir(), "pi-tickets-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const runWithInput = (input, ...args) => spawnSync("sh", [cli, ...args], { cwd, env, encoding: "utf8", input });
	return {
		cwd,
		write(status, filename, description, fields = {}) {
			const dir = join(cwd, ".tickets", status);
			mkdirSync(dir, { recursive: true });
			const type = fields.type ?? "chore";
			const epic = fields.epic ?? "n/a";
			const content = `description: ${description}\ntype: ${type}\nepic: ${epic}\n---\n`;
			writeFileSync(join(dir, filename), content);
			return content;
		},
		run: (...args) => runWithInput(undefined, ...args),
		runWithInput,
	};
}

function gitBoard(t) {
	const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
	const project = board(t, env);
	const { cwd } = project;
	const git = (...args) => {
		const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		return result.stdout.trim();
	};
	git("init", "--quiet", "--initial-branch=main");
	git("config", "user.name", "Ticket Test");
	git("config", "user.email", "test@example.com");
	const commit = (name) => {
		const file = `${name}.txt`;
		writeFileSync(join(cwd, file), `${name}\n`);
		git("add", "--", file);
		git("commit", "-m", name);
		return git("rev-parse", "HEAD");
	};
	return { ...project, git, commit };
}

test("list and show use the leading ID, not a hex word in the title", (t) => {
	const { write, run } = board(t);
	const content = write("1-todo", "61ba3e9d-rename-example-to-deadbeef.md", "Rename the example");
	write("1-todo", "project-notes-deadbeef.md", "Project notes");
	const listed = run("list");
	assert.equal(listed.status, 0, listed.stderr);
	const shortListed = run("ls");
	assert.equal(shortListed.status, 0, shortListed.stderr);
	assert.equal(shortListed.stdout, listed.stdout);
	assert.match(listed.stdout, /^todo \(1\):\n  61ba3e9d \| chore    \| Rename the example$/m);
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

test("list includes epic members in the ten newest tickets per status unless --all is given", (t) => {
	const { write, run } = board(t);
	const statuses = [["3-done", 20], ["1-todo", 11], ["2-active", 12]];
	for (const [status, count] of statuses) {
		for (let n = 1; n <= count; n++) {
			const id = `${status[0]}${String(n).padStart(7, "0")}`;
			write(status, `${id}-example.md`, `Ticket ${n}`, { epic: n % 2 === 0 ? "Launch" : "n/a" });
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
		for (let n = 1; n <= count; n++) {
			const id = `${status[0]}${String(n).padStart(7, "0")}`;
			assert.ok(rows.includes(`  ${id} | ${column("chore")} | ${n % 2 === 0 ? "[Launch] " : ""}Ticket ${n}`));
		}
		return [heading, ...rows.slice(0, 10), `  (and ${count - 10} more)`, ""].join("\n");
	});

	const listed = run("list");
	assert.equal(listed.status, 0, listed.stderr);
	assert.equal(listed.stdout, expected.join(""));
});

test("list sorts creation times to the nearest millisecond", (t) => {
	const statDir = mkdtempSync(join(tmpdir(), "pi-tickets-stat-"));
	t.after(() => rmSync(statDir, { recursive: true, force: true }));
	const fakeStat = join(statDir, "stat");
	writeFileSync(fakeStat, [
		"#!/bin/sh",
		'case "$1" in',
		"  --printf=*) shift 2 ;;",
		"  *) exit 2 ;;",
		"esac",
		"for path do",
		'  case "${path#./}" in',
		'    eeeeeeee-fallback.md) printf "0\\t-\\t101\\t1970-01-01 00:01:41.000000000 +0000\\t%s\\n" "$path" ;;',
		'    00000002-half-ms.md) printf "100\\t1970-01-01 00:01:40.000500000 +0000\\t999\\t1970-01-01 00:16:39.000000000 +0000\\t%s\\n" "$path" ;;',
		'    00000001-older-in-ms.md) printf "100\\t1970-01-01 00:01:40.000400000 +0000\\t999\\t1970-01-01 00:16:39.000000000 +0000\\t%s\\n" "$path" ;;',
		'    ffffffff-newer-in-ms.md) printf "100\\t1970-01-01 00:01:40.000499999 +0000\\t999\\t1970-01-01 00:16:39.000000000 +0000\\t%s\\n" "$path" ;;',
		"  esac",
		"done",
	].join("\n"), { mode: 0o755 });
	const env = { ...process.env, PATH: `${statDir}:${process.env.PATH}` };
	const { write, run } = board(t, env);
	write("1-todo", "eeeeeeee-fallback.md", "Use modification-time fallback");
	write("1-todo", "00000002-half-ms.md", "Round a half millisecond up");
	write("1-todo", "00000001-older-in-ms.md", "Tie by ID after rounding");
	write("1-todo", "ffffffff-newer-in-ms.md", "Do not sort by sub-millisecond time");

	const listed = run("list", "--all");
	assert.equal(listed.status, 0, listed.stderr);
	assert.deepEqual(listed.stdout.match(/^  ([\da-f]{8}) \|/gm)?.map((row) => row.slice(2, 10)), [
		"eeeeeeee", "00000002", "00000001", "ffffffff",
	]);
});

test("list counts only matching done tickets toward the limit", (t) => {
	const { write, run } = board(t);
	for (let n = 1; n <= 11; n++) {
		const id = String(n).padStart(8, "0");
		write("3-done", `${id}-example.md`, `Match ${n}`);
	}
	write("3-done", "ffffffff-other.md", "Different description");
	write("3-done", "notes.md", "Match 1");

	const exactlyTen = run("list", "--filter", "^match ([1-9]|10)$");
	assert.equal(exactlyTen.status, 0, exactlyTen.stderr);
	assert.equal((exactlyTen.stdout.match(/^  \d{8} \| chore    \| Match /gm) ?? []).length, 10);
	assert.doesNotMatch(exactlyTen.stdout, /\(and /);

	const eleven = run("list", "--search", "^match ");
	assert.equal(eleven.status, 0, eleven.stderr);
	assert.equal((eleven.stdout.match(/^  \d{8} \| chore    \| Match /gm) ?? []).length, 10);
	assert.match(eleven.stdout, /\n  \(and 1 more\)\ntodo \(0\):\n/);
	assert.match(eleven.stdout, /^done \(11\):$/m);
	assert.doesNotMatch(eleven.stdout, /Different description/);
});

test("list shows all tickets with epic prefixes unless --epic selects one", (t) => {
	const { write, run } = board(t);
	write("1-todo", "aaaaaaaa-launch-epic.md", "Run the launch", { type: "epic", epic: "Launch" });
	write("1-todo", "bbbbbbbb-launch-site.md", "Build the launch site", { epic: "launch" });
	write("2-active", "cccccccc-launch-email.md", "Send the launch email", { epic: "LAUNCH" });
	write("3-done", "dddddddd-other.md", "Unrelated work");
	write("3-done", "eeeeeeee-other-epic.md", "Other epic", { type: "epic", epic: "Other" });
	write("3-done", "ffffffff-other-child.md", "Other child", { epic: "Other" });

	const plain = run("list");
	assert.equal(plain.status, 0, plain.stderr);
	assert.match(plain.stdout, /^todo \(2\):$/m);
	assert.match(plain.stdout, /^done \(3\):$/m);
	assert.match(plain.stdout, /^active \(1\):$/m);
	for (const row of [
		`  aaaaaaaa | ${column("epic")} | [Launch] Run the launch`,
		`  bbbbbbbb | ${column("chore")} | [launch] Build the launch site`,
		`  cccccccc | ${column("chore")} | [LAUNCH] Send the launch email`,
		`  dddddddd | ${column("chore")} | Unrelated work`,
		`  eeeeeeee | ${column("epic")} | [Other] Other epic`,
		`  ffffffff | ${column("chore")} | [Other] Other child`,
	]) assert.ok(plain.stdout.split("\n").includes(row));
	assert.doesNotMatch(plain.stdout, /^epic:$/m);

	const filtered = run("ls", "--filter", "^build the launch site$");
	assert.equal(filtered.status, 0, filtered.stderr);
	assert.match(filtered.stdout, /^todo \(1\):\n  bbbbbbbb \| chore    \| \[launch\] Build the launch site$/m);
	assert.doesNotMatch(filtered.stdout, /Run the launch|Send the launch email|Other child/);

	const byName = run("list", "--epic", "lAuNcH");
	assert.equal(byName.status, 0, byName.stderr);
	assert.equal(
		byName.stdout,
		[
			"epic:",
			`  aaaaaaaa | ${column("epic")} | [Launch] Run the launch`,
			"done (0):",
			"  -",
			"todo (1):",
			`  bbbbbbbb | ${column("chore")} | [launch] Build the launch site`,
			"active (1):",
			`  cccccccc | ${column("chore")} | [LAUNCH] Send the launch email`,
			"",
		].join("\n"),
	);

	const byId = run("list", "--epic", "aaaa");
	assert.equal(byId.status, 0, byId.stderr);
	assert.equal(byId.stdout, byName.stdout);
});

test("list prefixes only nonempty epic headers other than n/a", (t) => {
	const { cwd, write, run } = board(t);
	const cases = [
		[undefined, ""], ["", ""], [" \t ", ""], [" n/A \t", ""],
		[" Launch Ready \t", "[Launch Ready] "], ["Orphan group", "[Orphan group] "],
	];
	for (const [index, [epic]] of cases.entries()) {
		const id = String(index + 1).padStart(8, "0");
		write("1-todo", `${id}-example.md`, "Example");
		writeFileSync(join(cwd, ".tickets", "1-todo", `${id}-example.md`),
			`description: Example\r\ntype: chore\r\n${epic === undefined ? "" : `epic: ${epic}\r\n`}---\r\nepic: Body only\r\n`);
	}
	const listed = run("ls");
	assert.equal(listed.status, 0, listed.stderr);
	assert.match(listed.stdout, /^todo \(6\):$/m);
	for (const [index, [, prefix]] of cases.entries()) {
		const id = String(index + 1).padStart(8, "0");
		assert.ok(listed.stdout.split("\n").includes(`  ${id} | ${column("chore")} | ${prefix}Example`));
	}
});

test("list parses frontmatter headers with needs and treats null epics as empty", (t) => {
	const { cwd, run } = board(t);
	const todo = join(cwd, ".tickets", "1-todo");
	mkdirSync(todo, { recursive: true });
	writeFileSync(join(todo, "aaaaaaaa-launch-epic.md"),
		"---\r\ndescription: Run the launch\r\ntype: epic\r\nepic: Launch Ready\r\nneeds: null\r\n---\r\n# Context\r\ndescription: Body only\r\n");
	writeFileSync(join(todo, "bbbbbbbb-build-site.md"),
		"---\ndescription: Build the site\ntype: feature\nepic: Launch Ready\nneeds: aaaaaaaa\n---\n# Context\ndescription: Body only\n");
	writeFileSync(join(todo, "cccccccc-handle-alerts.md"),
		"---\ndescription: Handle alerts\ntype: chore\nepic: null\nneeds: null\n---\n");

	const listed = run("list", "--all");
	assert.equal(listed.status, 0, listed.stderr);
	for (const row of [
		`  aaaaaaaa | ${column("epic")} | [Launch Ready] Run the launch`,
		`  bbbbbbbb | ${column("feature")} | [Launch Ready] Build the site`,
		`  cccccccc | ${column("chore")} | Handle alerts`,
	]) assert.ok(listed.stdout.split("\n").includes(row));
	assert.doesNotMatch(listed.stdout, /Body only|\[null\]/);

	const filtered = run("list", "--epic", "Launch Ready");
	assert.equal(filtered.status, 0, filtered.stderr);
	assert.ok(filtered.stdout.includes(`todo (1):\n  bbbbbbbb | feature  | [Launch Ready] Build the site`));
});

test("list validates filter and epic arguments", (t) => {
	const { write, run } = board(t);
	write("1-todo", "aaaaaaaa-launch-epic.md", "Run the launch", { type: "epic", epic: "Launch" });
	write("1-todo", "bbbbbbbb-child.md", "Member", { epic: "Launch" });
	write("1-todo", "cccccccc-plain.md", "Plain");

	const missing = run("list", "--epic", "Missing");
	assert.equal(missing.status, 1);
	assert.equal(missing.stderr, "fatal: epic not found: Missing\n");

	const notEpic = run("list", "--epic", "bbbbbbbb");
	assert.equal(notEpic.status, 1);
	assert.equal(notEpic.stderr, "fatal: not an epic ticket: bbbbbbbb\n");

	for (const args of [["--filter"], ["--epic"], ["member"]]) {
		const invalid = run("list", ...args);
		assert.equal(invalid.status, 2);
		assert.match(invalid.stderr, /^Usage:/);
	}

	const filtered = run("list", "--epic", "launch", "--filter", "^member$");
	assert.equal(filtered.status, 0, filtered.stderr);
	assert.match(filtered.stdout, /^epic:\n  aaaaaaaa \| epic     \| \[Launch\] Run the launch\ndone \(0\):\n  -\ntodo \(1\):\n  bbbbbbbb \| chore    \| \[Launch\] Member$/m);
});

test("list rejects ambiguous epic titles", (t) => {
	const { write, run } = board(t);
	write("1-todo", "aaaaaaaa-first-epic.md", "First epic", { type: "epic", epic: "Shared" });
	write("2-active", "bbbbbbbb-second-epic.md", "Second epic", { type: "epic", epic: "shared" });
	const ambiguous = run("list", "--epic", "SHARED");
	assert.equal(ambiguous.status, 1);
	assert.equal(ambiguous.stdout, "");
	assert.equal(ambiguous.stderr, "ambiguous epic 'SHARED'\n");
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

test("rm shows the full ID and description and deletes the confirmed ticket in any status", (t) => {
	const { cwd, write, runWithInput } = board(t);
	const notes = write("1-todo", "notes-a1b2c3d4.md", "Keep these notes");
	const tickets = [
		["1-todo", "a1b2c3d4-first-example.md", "a1b2c3d4", "First example"],
		["2-active", "a1b2c3e4-second-example.md", "a1b2c3e", "Second example"],
		["3-done", "deadbeef-third-example.md", "dead", "Third example"],
	];
	for (const [status, file, , description] of tickets) write(status, file, description);

	for (const [index, [status, file, id, description]] of tickets.entries()) {
		const removed = runWithInput(index === 0 ? "y\n" : "YES\n", "rm", id);
		assert.equal(removed.status, 0, removed.stderr);
		assert.equal(removed.stdout, `${file.slice(0, 8)} | ${description}\n`);
		assert.equal(removed.stderr, "Remove this ticket? [y/N] ");
		assert.equal(existsSync(join(cwd, ".tickets", status, file)), false);
		for (const [otherStatus, otherFile] of tickets.slice(index + 1)) {
			assert.equal(existsSync(join(cwd, ".tickets", otherStatus, otherFile)), true);
		}
	}
	assert.equal(readFileSync(join(cwd, ".tickets", "1-todo", "notes-a1b2c3d4.md"), "utf8"), notes);
});

test("rm leaves the file in place without an affirmative answer", (t) => {
	const { cwd, write, runWithInput } = board(t);
	const file = "61ba3e9d-example.md";
	const content = write("2-active", file, "Example ticket");
	for (const input of ["n\n", "\n", "", "yes please\n"]) {
		const removed = runWithInput(input, "rm", "61ba");
		assert.equal(removed.status, 0, removed.stderr);
		assert.equal(removed.stdout, "61ba3e9d | Example ticket\n");
		assert.equal(removed.stderr, "Remove this ticket? [y/N] ");
		assert.equal(readFileSync(join(cwd, ".tickets", "2-active", file), "utf8"), content);
	}
});

test("rm rejects lookup and usage errors without deleting tickets", (t) => {
	const { cwd, write, run, runWithInput } = board(t);
	const first = write("1-todo", "61ba3e9d-first-example.md", "First example");
	const second = write("3-done", "61be0000-second-example.md", "Second example");
	for (const [args, status] of [
		[["61b"], 1], [["deadbeef"], 1], [["61*"], 2], [[], 2], [["61ba3e9d", "61be0000"], 2],
	]) {
		const removed = runWithInput("y\n", "rm", ...args);
		assert.equal(removed.status, status);
		assert.equal(removed.stdout, "");
		assert.equal(removed.stderr, run("show", ...args).stderr);
	}
	assert.equal(readFileSync(join(cwd, ".tickets", "1-todo", "61ba3e9d-first-example.md"), "utf8"), first);
	assert.equal(readFileSync(join(cwd, ".tickets", "3-done", "61be0000-second-example.md"), "utf8"), second);
});

test("diff uses the same lookup errors as show", (t) => {
	const { write, run } = board(t);
	write("1-todo", "61ba3e9d-first-example.md", "First example");
	write("3-done", "61be0000-second-example.md", "Second example");
	for (const [prefix, status] of [["61b", 1], ["deadbeef", 1], ["61*", 2]]) {
		const diff = run("diff", prefix);
		assert.equal(diff.status, status);
		assert.equal(diff.stdout, "");
		assert.equal(diff.stderr, run("show", prefix).stderr);
	}
});

test("diff shows only patches for commits with the full ID on a line in a ticket note", (t) => {
	const { write, run, git, commit } = gitBoard(t);
	write("3-done", "61ba3e9d-first-example.md", "First example");
	write("2-active", "deadbeef-second-example.md", "Second example");
	const first = commit("first");
	const shared = commit("shared");
	const unrelated = commit("unrelated");
	const unnoted = commit("unnoted");
	git("notes", "--ref=tickets", "add", "-m", "61ba3e9d", first);
	git("notes", "--ref=tickets", "add", "-m", "deadbeef\n61ba3e9d", shared);
	git("notes", "--ref=tickets", "add", "-m", "61ba\nSee 61ba3e9d\n61ba3e9d0", unrelated);
	git("notes", "--ref=tickets", "add", "-m", "61ba3e9d", git("rev-parse", `${unnoted}:unnoted.txt`));
	git("notes", "--ref=other", "add", "-m", "61ba3e9d", unnoted);
	git("config", "core.notesRef", "refs/notes/other");

	for (const id of ["61ba3e9d", "61ba"]) {
		const diff = run("diff", id);
		assert.equal(diff.status, 0, diff.stderr);
		assert.deepEqual((diff.stdout.match(/^commit .+$/gm) ?? []).sort(), [`commit ${first}`, `commit ${shared}`].sort());
		assert.match(diff.stdout, /^\+first$/m);
		assert.match(diff.stdout, /^\+shared$/m);
		assert.doesNotMatch(diff.stdout, /unrelated|unnoted|\x1b/);
	}
	const diff = run("diff", "dead");
	assert.equal(diff.status, 0, diff.stderr);
	assert.deepEqual(diff.stdout.match(/^commit .+$/gm), [`commit ${shared}`]);
	assert.match(diff.stdout, /^\+shared$/m);
});

test("diff shows the first-parent patch of a noted merge outside the branch history", (t) => {
	const { write, run, git, commit } = gitBoard(t);
	write("1-todo", "61ba3e9d-example.md", "Example ticket");
	const root = commit("main");
	git("checkout", "--detach");
	const topic = commit("topic");
	git("checkout", "--detach", root);
	git("merge", "--no-ff", "-m", "Merge topic", topic);
	const merge = git("rev-parse", "HEAD");
	git("notes", "--ref=tickets", "add", "-m", "61ba3e9d", merge);
	git("checkout", "main");

	const diff = run("diff", "61ba3e9d");
	assert.equal(diff.status, 0, diff.stderr);
	assert.deepEqual(diff.stdout.match(/^commit .+$/gm), [`commit ${merge}`]);
	assert.match(diff.stdout, /^\+topic$/m);
});

test("diff reports no commits when the notes ref is absent or has no match", (t) => {
	const { write, run, git, commit } = gitBoard(t);
	write("1-todo", "61ba3e9d-example.md", "Example ticket");
	const check = () => {
		const diff = run("diff", "61ba");
		assert.equal(diff.status, 0, diff.stderr);
		assert.equal(diff.stdout, "No commits reference ticket 61ba3e9d.\n");
		assert.equal(diff.stderr, "");
	};
	check();
	git("notes", "--ref=tickets", "add", "-m", "deadbeef", commit("unrelated"));
	check();
});
