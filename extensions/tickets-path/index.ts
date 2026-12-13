import { constants } from "node:fs";
import { access, mkdir, readFile, readlink, stat, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

function hasCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

async function hasSameContents(path: string, target: string): Promise<boolean> {
	try {
		if (!(await stat(path)).isFile()) return false;
		await access(path, constants.R_OK | constants.X_OK);
		const [existing, expected] = await Promise.all([readFile(path), readFile(target)]);
		return existing.equals(expected);
	} catch {
		return false;
	}
}

const warningKey = Symbol.for("pi-tickets.path-warnings");
const warningScope = globalThis as typeof globalThis & { [warningKey]?: Set<string> };
const warnings = warningScope[warningKey] ??= new Set<string>();

// Only link the standalone executable. Neither interface imports code from the other.
export async function linkTicketsCommand(source: string, binDir: string): Promise<void> {
	const target = resolve(source);
	try {
		if (!(await stat(target)).isFile()) return;
		await access(target, constants.R_OK | constants.X_OK);
	} catch (error) {
		// An extension-only installation must still load without the CLI.
		if (hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR")) return;
		throw error;
	}

	await mkdir(binDir, { recursive: true });
	const destination = join(binDir, "tickets");
	try {
		// Exclusive creation also protects commands installed by another Pi process.
		await symlink(target, destination, "file");
	} catch (error) {
		if (!hasCode(error, "EEXIST")) throw error;
		try {
			if (resolve(binDir, await readlink(destination)) === target) return;
		} catch (error) {
			if (!hasCode(error, "EINVAL")) throw error;
		}
		// Another copy of this package can already have installed an identical CLI.
		// Keep it in place instead of warning or replacing it on every session start.
		if (await hasSameContents(destination, target)) return;
		throw new Error(`Refusing to replace the existing command at ${destination}.`);
	}
}

export default function ticketsPath(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx) => {
		// The standalone CLI needs a POSIX shell; do not install a native Windows command.
		if (process.platform === "win32") return;
		try {
			const source = fileURLToPath(new URL("../../bin/tickets", import.meta.url));
			await linkTicketsCommand(source, join(getAgentDir(), "bin"));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (ctx.hasUI && !warnings.has(message)) {
				warnings.add(message);
				ctx.ui.notify(`Could not install tickets on PATH: ${message}`, "warning");
			}
		}
	});
}
