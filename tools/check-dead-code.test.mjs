import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { checkDeadCode } from "./check-dead-code.mjs";

const roots = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "yonder-client-dead-code-"));
	roots.push(root);
	const put = (path, contents) => {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), contents);
	};
	put(
		"apps/web/package.json",
		JSON.stringify({ name: "@yonder/web", version: "0.0.1", dependencies: { "@yonder/ui-tokens": "0.0.1" } }),
	);
	put("apps/web/src/main.tsx", 'import { token } from "@yonder/ui-tokens";\nexport const x = token;\n');
	put(
		"packages/ui/tokens/package.json",
		JSON.stringify({ name: "@yonder/ui-tokens", version: "0.0.1", exports: "./src/index.ts" }),
	);
	put("packages/ui/tokens/src/index.ts", "export const token = 1;\n");
	return { root, put };
}

function run(root) {
	return execFileSync(process.execPath, [join(import.meta.dirname, "check-dead-code.mjs"), "--root", root], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
}

describe("check-dead-code", () => {
	test("ignores bundled copies in the local internal build output", () => {
		const { root, put } = fixture();
		const dir = "apps/desktop/.data/internal-test/Yonder Internal.app/Contents/Resources/artifact-scripts";
		put(`${dir}/render.mjs`, "export const render = 1;");
		put(`${dir}/package.json`, JSON.stringify({ dependencies: { playwright: "1" } }));
		expect(run(root)).toMatch(/dead-code check passed/);
	});

	test("passes when all production files and dependencies are reachable", () => {
		const { root } = fixture();
		expect(checkDeadCode(root)).toEqual({ deadFiles: [], unusedDeps: [], staticTauriImports: [] });
		expect(run(root)).toMatch(/dead-code check passed/);
	});

	test("fails on an unreachable orphan file", () => {
		const { root, put } = fixture();
		put("apps/web/src/orphan.tsx", "export const Unused = () => null;\n");
		expect(checkDeadCode(root).deadFiles).toEqual(["apps/web/src/orphan.tsx"]);
		expect(() => run(root)).toThrow(/unreachable production file apps\/web\/src\/orphan\.tsx/);
	});

	test("fails on a mutually importing dead island unreachable from entry", () => {
		const { root, put } = fixture();
		put("apps/web/src/dead-a.ts", 'import { b } from "./dead-b.ts";\nexport const a = () => b();\n');
		put("apps/web/src/dead-b.ts", 'import { a } from "./dead-a.ts";\nexport const b = () => a();\n');
		expect(checkDeadCode(root).deadFiles).toEqual(["apps/web/src/dead-a.ts", "apps/web/src/dead-b.ts"]);
	});

	test("fails on an unused dependency in package.json", () => {
		const { root, put } = fixture();
		put(
			"apps/web/package.json",
			JSON.stringify({
				name: "@yonder/web",
				version: "0.0.1",
				dependencies: { "@yonder/ui-tokens": "0.0.1", lenis: "1.3.27" },
			}),
		);
		expect(checkDeadCode(root).unusedDeps).toEqual([{ manifest: "apps/web/package.json", dep: "lenis" }]);
		expect(() => run(root)).toThrow(/unused dependency "lenis"/);
	});

	test("allows explicit runtime-implicit deps and test fixtures", () => {
		const { root, put } = fixture();
		put(
			"apps/web/package.json",
			JSON.stringify({
				name: "@yonder/web",
				version: "0.0.1",
				dependencies: { "@yonder/ui-tokens": "0.0.1", "readable-stream": "4.7.0" },
			}),
		);
		put("apps/web/src/demo.fixtures.tsx", "export const fixtureRow = {};\n");
		expect(checkDeadCode(root)).toEqual({ deadFiles: [], unusedDeps: [], staticTauriImports: [] });
	});

	test("fails on static @tauri-apps runtime imports in apps/web/src while allowing type-only and dynamic imports", () => {
		const { root, put } = fixture();
		put(
			"apps/web/src/main.tsx",
			[
				'import type { UnlistenFn } from "@tauri-apps/api/event";',
				'import { token } from "@yonder/ui-tokens";',
				'export const load = () => import("@tauri-apps/api/core");',
				"export const x = token;",
			].join("\n"),
		);
		expect(checkDeadCode(root).staticTauriImports).toEqual([]);

		put("apps/web/src/main.tsx", 'import { invoke } from "@tauri-apps/api/core";\nexport const x = invoke;\n');
		expect(checkDeadCode(root).staticTauriImports).toEqual([
			{ file: "apps/web/src/main.tsx", specifier: "@tauri-apps/api/core" },
		]);
		expect(() => run(root)).toThrow(/static Tauri runtime import "@tauri-apps\/api\/core"/);
	});
});
