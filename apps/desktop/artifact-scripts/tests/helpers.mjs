import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const NODE = process.execPath;
export const PYTHON =
	process.env.ARTIFACT_TEST_PYTHON ??
	(fs.existsSync("/tmp/artifact-gates-venv/bin/python3") ? "/tmp/artifact-gates-venv/bin/python3" : "python3");

export function tmpdir(prefix = "gates-") {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function run(cmd, args, opts = {}) {
	return spawnSync(cmd, args, {
		encoding: "utf8",
		timeout: 180000,
		...opts,
		env: { ...process.env, ...(opts.env ?? {}) },
	});
}

export function renderAudit(args, opts) {
	const r = run(NODE, [path.join(ROOT, "render_audit.mjs"), ...args], opts);
	let report = null;
	try {
		report = JSON.parse(r.stdout);
	} catch {
		// not JSON (e.g. --help)
	}
	return { ...r, report };
}

/** Why the real render tests cannot run here, or null when they can. */
export function renderUnavailable() {
	const d = tmpdir("probe-");
	fs.writeFileSync(path.join(d, "a.html"), "<!DOCTYPE html><title>t</title><p>x</p>");
	const r = renderAudit(["--html", path.join(d, "a.html"), "--pdf", path.join(d, "a.pdf"), "--no-png"]);
	return r.status === 0 ? null : `Playwright/Chromium unavailable: ${r.report?.error ?? r.stderr}`;
}

/** Why the pdftoppm shim cannot run, or null. */
export function shimUnavailable() {
	const r = run(PYTHON, ["-c", "import pypdfium2, PIL"]);
	return r.status === 0 ? null : "python with pypdfium2 + pillow unavailable";
}

/** A bin dir whose `pdftoppm` is our shim (what the desktop app installs as runtime/bin/pdftoppm). */
export function shimBin() {
	const d = tmpdir("bin-");
	const exe = path.join(d, "pdftoppm");
	fs.writeFileSync(exe, `#!/bin/sh\nexec "${PYTHON}" "${path.join(ROOT, "pdftoppm_shim.py")}" "$@"\n`, { mode: 0o755 });
	return exe;
}

/** Real PNG with a non-trivial gradient (no external deps). */
export function makePng(w, h) {
	const crcTable = new Int32Array(256).map((_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c;
	});
	const crc = (buf) => {
		let c = -1;
		for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
		return (c ^ -1) >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type), data]);
		const c = Buffer.alloc(4);
		c.writeUInt32BE(crc(td));
		return Buffer.concat([len, td, c]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	const raw = Buffer.alloc((w * 3 + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (w * 3 + 1)] = 0;
		for (let x = 0; x < w; x++) {
			const o = y * (w * 3 + 1) + 1 + x * 3;
			raw[o] = (x * 255) / w;
			raw[o + 1] = (y * 255) / h;
			raw[o + 2] = 128;
		}
	}
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", ihdr),
		chunk("IDAT", zlib.deflateSync(raw)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

export const pngUri = (w, h) => `data:image/png;base64,${makePng(w, h).toString("base64")}`;

export const FONT = process.platform === "darwin" ? "Helvetica" : "Liberation Sans";

export const PRINT_CSS = `@page { size: A4; margin: 0; }
* { box-sizing: border-box; print-color-adjust: exact; }
body { margin: 0; font-family: '${FONT}', sans-serif; }
.page { min-height: 297mm; padding: 2cm; break-after: page; }
img { display: block; max-width: 100%; height: auto; }`;

export function html(body, css = "") {
	return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Test doc</title><style>${PRINT_CSS}\n${css}</style></head><body>${body}</body></html>`;
}

/** Write html to <dir>/.src/index.html, return paths. */
export function project(body, css = "") {
	const dir = tmpdir("proj-");
	fs.mkdirSync(path.join(dir, ".src"));
	const htmlPath = path.join(dir, ".src", "index.html");
	fs.writeFileSync(htmlPath, html(body, css));
	return { dir, htmlPath, pdfPath: path.join(dir, "out.pdf") };
}

export const GATE_FLAGS = [
	"--require-geometry",
	"--require-text-floor",
	"--require-image-resolution",
	"--hermetic",
	"--gate",
];
