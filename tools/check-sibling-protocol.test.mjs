import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkSiblingProtocol } from "./check-sibling-protocol.mjs";

const SCRIPT = fileURLToPath(new URL("./check-sibling-protocol.mjs", import.meta.url));

function makePair(t) {
	const base = mkdtempSync(join(tmpdir(), "yonder-sibling-protocol-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const client = join(base, "yonder-client");
	const server = join(base, "yonder");
	mkdirSync(join(client, "packages/protocol/src"), { recursive: true });
	mkdirSync(join(server, "packages/protocol/src"), { recursive: true });
	return { base, client, server };
}

test("skips cleanly with warning when sibling yonder checkout is absent", (t) => {
	const base = mkdtempSync(join(tmpdir(), "yonder-sibling-missing-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const client = join(base, "yonder-client");
	mkdirSync(join(client, "packages/protocol/src"), { recursive: true });
	writeFileSync(join(client, "packages/protocol/src/index.ts"), "export const v = 1;\n");

	const res = checkSiblingProtocol(client, {});
	assert.equal(res.missing, true);
	assert.deepEqual(res.files, []);

	const cli = spawnSync(process.execPath, [SCRIPT, "--root", client], {
		env: { ...process.env, YONDER_SERVER_DIR: "" },
		encoding: "utf8",
	});
	assert.equal(cli.status, 0);
	assert.match(cli.stderr, /skipping the sibling-protocol check/);
});

test("passes when sibling packages/protocol/src matches byte-for-byte", (t) => {
	const { client, server } = makePair(t);
	writeFileSync(join(client, "packages/protocol/src/index.ts"), "export type Foo = string;\n");
	writeFileSync(join(server, "packages/protocol/src/index.ts"), "export type Foo = string;\n");

	const res = checkSiblingProtocol(client, { YONDER_SERVER_DIR: server });
	assert.equal(res.missing, false);
	assert.equal(res.count, 1);
	assert.deepEqual(res.files, []);

	const cli = spawnSync(process.execPath, [SCRIPT, "--root", client], {
		env: { ...process.env, YONDER_SERVER_DIR: server },
		encoding: "utf8",
	});
	assert.equal(cli.status, 0);
	assert.match(cli.stdout, /sibling-protocol check passed/);
});

test("fails and prints sync command when client protocol drifts from sibling server", (t) => {
	const { client, server } = makePair(t);
	writeFileSync(join(client, "packages/protocol/src/index.ts"), "export type Foo = number;\n");
	writeFileSync(join(server, "packages/protocol/src/index.ts"), "export type Foo = string;\n");
	writeFileSync(join(client, "packages/protocol/src/extra.ts"), "export const a = 1;\n");

	const res = checkSiblingProtocol(client, { YONDER_SERVER_DIR: server });
	assert.equal(res.missing, false);
	assert.deepEqual(res.files, ["packages/protocol/src/extra.ts", "packages/protocol/src/index.ts"]);

	const cli = spawnSync(process.execPath, [SCRIPT, "--root", client], {
		env: { ...process.env, YONDER_SERVER_DIR: server },
		encoding: "utf8",
	});
	assert.equal(cli.status, 1);
	assert.match(cli.stderr, /packages\/protocol\/src\/index\.ts/);
	assert.match(cli.stderr, /cd \.\.\/yonder && npm run sync:shared/);
});
