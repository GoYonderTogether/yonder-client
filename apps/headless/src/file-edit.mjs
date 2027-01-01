import { hash, randomBytes } from "node:crypto";
import { constants, lstatSync, renameSync, unlinkSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";

const conflict = () => ({ ok: false, error: "conflict" });
const identity = (file) => lstatSync(file, { bigint: true, throwIfNoEntry: false });
const sameInode = (a, b) => b?.isFile() && a.dev === b.dev && a.ino === b.ino;
const sameVersion = (a, b) =>
	sameInode(a, b) &&
	a.nlink === b.nlink &&
	a.size === b.size &&
	a.mtimeNs === b.mtimeNs &&
	a.ctimeNs === b.ctimeNs &&
	a.mode === b.mode;

async function readVersion(target, version, expectedHash) {
	// Opening without truncation checks the file's own write permission even if its directory is writable.
	const file = await open(target, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		if (!sameVersion(version, await file.stat({ bigint: true }))) return null;
		const bytes = await file.readFile();
		return hash("sha256", bytes) === expectedHash ? bytes : null;
	} finally {
		await file.close();
	}
}

export async function editFile(target, args, expiresAt) {
	const version = await lstat(target, { bigint: true });
	// Replacing one name of a hard-linked file would silently detach its other names.
	if (!version.isFile() || version.nlink !== 1n || version.mode & 0o7000n)
		return { ok: false, error: "unsupported_file" };
	if (!(version.mode & 0o222n)) return { ok: false, error: "permission_denied" };
	if (!args.expectedHash) return conflict();
	const dir = await realpath(path.dirname(target));
	const destination = path.join(dir, path.basename(target));
	const temp = path.join(dir, `.yonder-edit-${randomBytes(16).toString("hex")}`);
	let staged;
	try {
		const bytes = await readVersion(destination, version, args.expectedHash);
		if (!bytes) return conflict();
		let content = args.content;
		let replacements;
		if (args.oldString !== undefined) {
			if (
				typeof args.oldString !== "string" ||
				!args.oldString ||
				typeof args.newString !== "string" ||
				content !== undefined
			)
				return { ok: false, error: "path_invalid" };
			const parts = bytes.toString("utf8").split(args.oldString);
			if (parts.length === 1) return { ok: false, error: "no_match" };
			if (!args.replaceAll && parts.length > 2) return { ok: false, error: "multiple_matches" };
			replacements = parts.length - 1;
			content = parts.join(args.newString);
		} else if (typeof content !== "string" || args.newString !== undefined || args.replaceAll !== undefined) {
			return { ok: false, error: "path_invalid" };
		}
		const next = Buffer.from(content, "utf8");
		const output = await open(temp, "wx", 0o600);
		try {
			staged = await output.stat({ bigint: true });
			await output.writeFile(next);
			if (staged.uid !== version.uid || staged.gid !== version.gid)
				await output.chown(Number(version.uid), Number(version.gid));
			await output.chmod(Number(version.mode & 0o777n));
			staged = await output.stat({ bigint: true });
			await output.sync();
		} finally {
			await output.close();
		}
		if (!(await readVersion(destination, version, args.expectedHash))) return conflict();
		// No await between the last identity checks and rename: two edits in this daemon cannot both win.
		if (!sameVersion(version, identity(target)) || !sameVersion(staged, identity(temp)) || staged.nlink !== 1n)
			return conflict();
		if (expiresAt !== undefined && !(Date.parse(expiresAt) > Date.now())) return { ok: false, error: "cancelled" };
		renameSync(temp, destination);
		staged = undefined;
		return {
			ok: true,
			result: { kind: "edit", path: target, hash: hash("sha256", next), ...(replacements ? { replacements } : {}) },
		};
	} catch (error) {
		if (["ELOOP", "ENOENT", "ENOTDIR", "EISDIR"].includes(error.code)) return conflict();
		throw error;
	} finally {
		if (staged && sameInode(staged, identity(temp))) unlinkSync(temp);
	}
}
