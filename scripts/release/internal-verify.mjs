import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { internalOrigin } from "./internal-origin.mjs";

export function internalFiles(folder, target, origin) {
	assert.ok(target === "web" || target === "mini");
	const output = join(folder, "dist");
	assert.ok(lstatSync(output).isDirectory());
	const files = {};
	let bound = false;
	for (const item of readdirSync(output, { recursive: true, withFileTypes: true })) {
		if (item.isDirectory()) continue;
		assert.ok(item.isFile(), "Non-regular build output");
		const file = join(item.parentPath, item.name);
		const data = readFileSync(file);
		const key = relative(output, file).split(sep).join("/");
		if (
			(target === "mini" ? key === "common.js" : key.endsWith(".js")) &&
			["`", '"', "'"].some((q) => data.includes(q + origin + q))
		)
			bound = true;
		files[key] = createHash("sha256").update(data).digest("hex");
	}
	assert.ok(bound, "Missing internal API origin in generated JavaScript");
	if (target === "mini") {
		assert.ok(files["app.json"]);
		const project = JSON.parse(readFileSync(join(output, "project.config.json"), "utf8"));
		assert.ok(project.appid === "touristappid" && project.miniprogramRoot === "./", "Expected isolated guest preview");
	} else {
		const html = readFileSync(join(output, "index.html"), "utf8");
		const socket = origin.replace(/^http/, "ws");
		assert.ok(
			html.includes(
				`connect-src 'self' ${origin} ${socket} ipc: http://ipc.localhost https://ipc.localhost blob: data:;`,
			),
			"Invalid internal web CSP",
		);
	}
	return files;
}

export function verify(folder, target, origin) {
	const receipt = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
	assert.ok(
		receipt.target === target && receipt.environment === "internal" && receipt.origin === internalOrigin(origin),
		"Unexpected target or origin",
	);
	assert.match(receipt.commit, /^[a-f0-9]{40}$/);
	assert.ok(typeof receipt.dirty === "boolean" && typeof receipt.version === "string" && receipt.version);
	assert.deepEqual(internalFiles(folder, target, receipt.origin), receipt.files);
}

if (import.meta.main) {
	const [target, folder, ...extra] = process.argv.slice(2);
	if (!folder || extra.length) throw new Error("Usage: node scripts/release/internal-verify.mjs web|mini <folder>");
	verify(folder, target, process.env.VITE_API_BASE);
	console.log("Internal build matches local manifest");
}
