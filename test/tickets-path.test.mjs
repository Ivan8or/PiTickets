import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
	readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { findPackageJSON } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { linkTicketsCommand } from "../extensions/tickets-path/index.ts";

const posix = { skip: process.platform === "win32" };

function fixture(t, { cli = true } = {}) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pi tickets path ")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const packageDir = join(root, "package");
	const source = join(packageDir, "bin", "tickets");
	const agentDir = join(root, "agent");
	const binDir = join(agentDir, "bin");
	const destination = join(binDir, "tickets");
	if (cli) {
		mkdirSync(dirname(source), { recursive: true });
		cpSync(new URL("../bin/tickets", import.meta.url), source);
	}
	const run = (command) => spawnSync("/bin/sh", ["-c", command], {
		cwd: root, env: { HOME: root, PATH: `${binDir}:/usr/bin:/bin` }, encoding: "utf8",
	});
	return { root, packageDir, source, agentDir, binDir, destination, run };
}

async function loadHelper(t, project) {
	mkdirSync(project.packageDir, { recursive: true });
	writeFileSync(join(project.packageDir, "package.json"), JSON.stringify({ type: "module" }));
	const extensionDir = join(project.packageDir, "extensions", "tickets-path");
	cpSync(new URL("../extensions/tickets-path/", import.meta.url), extensionDir, { recursive: true });
	const dependencies = join(project.packageDir, "node_modules", "@earendil-works");
	mkdirSync(dependencies, { recursive: true });
	const host = findPackageJSON("@earendil-works/pi-coding-agent", import.meta.url);
	symlinkSync(dirname(host), join(dependencies, "pi-coding-agent"), "junction");
	const { default: register } = await import(pathToFileURL(join(extensionDir, "index.ts")));
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = project.agentDir;
	t.after(() => {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
	});
	const hooks = new Map();
	const notifications = [];
	register({ on: (event, handler) => hooks.set(event, handler) });
	const ctx = { hasUI: true, ui: { notify: (...args) => notifications.push(args) } };
	return {
		hooks, notifications,
		start: (reason = "startup") => hooks.get("session_start")({ reason }, ctx),
	};
}

test("the package declares the independent PATH helper", () => {
	const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.ok(manifest.pi.extensions.includes("./extensions/tickets-path/index.ts"));
	assert.ok(manifest.pi.extensions.includes("./extensions/tickets-commands/index.ts"));
});

test("the helper exposes the standalone CLI in a clean non-Pi shell", posix, async (t) => {
	const project = fixture(t);
	await linkTicketsCommand(project.source, project.binDir);
	assert.equal(readlinkSync(project.destination), project.source);
	const result = project.run("command -v tickets && tickets help");
	assert.equal(result.status, 0, result.stderr);
	assert.ok(result.stdout.startsWith(`${project.destination}\nUsage: tickets [command]\n`));
	assert.equal(existsSync(join(project.packageDir, "extensions")), false);
});

test("repeated and concurrent registration keeps the same symlink", posix, async (t) => {
	const { source, binDir, destination } = fixture(t);
	await Promise.all(Array.from({ length: 8 }, () => linkTicketsCommand(source, binDir)));
	const inode = lstatSync(destination).ino;
	await linkTicketsCommand(source, binDir);
	assert.equal(lstatSync(destination).ino, inode);
	assert.equal(readlinkSync(destination), source);
});

test("registration accepts an existing relative link to the same executable", posix, async (t) => {
	const { source, binDir, destination } = fixture(t);
	mkdirSync(binDir, { recursive: true });
	const target = relative(binDir, source);
	symlinkSync(target, destination);
	await linkTicketsCommand(source, binDir);
	assert.equal(readlinkSync(destination), target);
});

test("registration accepts an identical copy of the bundled executable", posix, async (t) => {
	const { source, binDir, destination } = fixture(t);
	mkdirSync(binDir, { recursive: true });
	cpSync(source, destination);
	await linkTicketsCommand(source, binDir);
	assert.ok(lstatSync(destination).isFile());
	assert.deepEqual(readFileSync(destination), readFileSync(source));
});

test("registration accepts a link to an identical CLI from another package copy", posix, async (t) => {
	const { root, source, binDir, destination } = fixture(t);
	const previousCopy = join(root, "previous-package", "bin", "tickets");
	mkdirSync(dirname(previousCopy), { recursive: true });
	cpSync(source, previousCopy);
	mkdirSync(binDir, { recursive: true });
	symlinkSync(previousCopy, destination);
	await linkTicketsCommand(source, binDir);
	assert.equal(readlinkSync(destination), previousCopy);
});

for (const kind of ["file", "directory", "symlink", "broken symlink"]) {
	test(`registration preserves a conflicting ${kind}`, posix, async (t) => {
		const { root, source, binDir, destination } = fixture(t);
		mkdirSync(binDir, { recursive: true });
		const foreign = join(root, "foreign-command");
		if (kind !== "broken symlink") writeFileSync(foreign, "leave this alone\n");
		if (kind === "file") writeFileSync(destination, "existing command\n");
		else if (kind === "directory") mkdirSync(destination);
		else symlinkSync(foreign, destination);
		const before = lstatSync(destination);
		await assert.rejects(linkTicketsCommand(source, binDir), /Refusing to replace the existing command/);
		assert.equal(lstatSync(destination).ino, before.ino);
		if (kind === "file") assert.equal(readFileSync(destination, "utf8"), "existing command\n");
		else if (kind === "directory") assert.ok(lstatSync(destination).isDirectory());
		else assert.equal(readlinkSync(destination), foreign);
	});
}

test("registration skips a missing CLI without creating the bin directory", posix, async (t) => {
	const { source, binDir } = fixture(t, { cli: false });
	await linkTicketsCommand(source, binDir);
	assert.equal(existsSync(binDir), false);
});

test("registration skips a directory in place of the CLI", posix, async (t) => {
	const { source, binDir } = fixture(t, { cli: false });
	mkdirSync(source, { recursive: true });
	await linkTicketsCommand(source, binDir);
	assert.equal(existsSync(binDir), false);
});

test("registration rejects a non-executable CLI without changing its mode", posix, async (t) => {
	const { source, binDir } = fixture(t);
	chmodSync(source, 0o644);
	await assert.rejects(linkTicketsCommand(source, binDir), { code: "EACCES" });
	assert.equal(lstatSync(source).mode & 0o777, 0o644);
	assert.equal(existsSync(binDir), false);
});

test("registration can restore a manually removed link", posix, async (t) => {
	const { source, binDir, destination } = fixture(t);
	await linkTicketsCommand(source, binDir);
	unlinkSync(destination);
	await linkTicketsCommand(source, binDir);
	assert.equal(readlinkSync(destination), source);
});

test("the extension uses the effective agent directory and retains the link on exit", posix, async (t) => {
	const project = fixture(t);
	const helper = await loadHelper(t, project);
	assert.equal(existsSync(project.binDir), false);
	await helper.start();
	assert.equal(readlinkSync(project.destination), project.source);
	const inode = lstatSync(project.destination).ino;
	await helper.start("reload");
	assert.equal(lstatSync(project.destination).ino, inode);
	await helper.hooks.get("session_shutdown")?.({ reason: "quit" }, {});
	assert.equal(project.run("tickets help").status, 0);
	assert.deepEqual(helper.notifications, []);
	assert.equal(existsSync(join(project.packageDir, "extensions", "tickets-commands")), false);
});

test("the extension loads without the CLI", posix, async (t) => {
	const project = fixture(t, { cli: false });
	const helper = await loadHelper(t, project);
	await helper.start();
	assert.equal(existsSync(project.binDir), false);
	assert.deepEqual(helper.notifications, []);
});

test("a registration failure warns once without breaking the session", posix, async (t) => {
	const project = fixture(t);
	mkdirSync(project.binDir, { recursive: true });
	writeFileSync(project.destination, "do not overwrite\n");
	const helper = await loadHelper(t, project);
	await helper.start();
	await helper.start("reload");
	await helper.start("reload");
	assert.equal(readFileSync(project.destination, "utf8"), "do not overwrite\n");
	assert.equal(helper.notifications.length, 1);
	assert.match(helper.notifications[0][0], /Could not install tickets on PATH: Refusing to replace/);
	assert.equal(helper.notifications[0][1], "warning");
});

test("an identical existing CLI copy does not produce a PATH warning", posix, async (t) => {
	const project = fixture(t);
	mkdirSync(project.binDir, { recursive: true });
	cpSync(project.source, project.destination);
	const helper = await loadHelper(t, project);
	await helper.start();
	assert.deepEqual(helper.notifications, []);
	assert.deepEqual(readFileSync(project.destination), readFileSync(project.source));
});

test("manual removal works after deleting the installed package", posix, async (t) => {
	const project = fixture(t);
	await linkTicketsCommand(project.source, project.binDir);
	rmSync(project.packageDir, { recursive: true });
	assert.ok(lstatSync(project.destination).isSymbolicLink());
	assert.notEqual(project.run("command -v tickets").status, 0);
	unlinkSync(project.destination);
	assert.equal(existsSync(project.destination), false);
});
