import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkImportFanout, countStaticImports, writeBaseline } from "./check-import-fanout.mjs";

function makeTempRepo() {
	const dir = mkdtempSync(join(tmpdir(), "yonder-fanout-"));
	mkdirSync(join(dir, "apps/web/src/app"), { recursive: true });
	mkdirSync(join(dir, "apps/web/src/dev"), { recursive: true });
	mkdirSync(join(dir, "tools"), { recursive: true });
	return dir;
}

function importsBlock(count) {
	return Array.from({ length: count }, (_, i) => `import { x${i} } from "./m${i}";`).join("\n");
}

test("countStaticImports counts static ES imports and ignores comments and dynamic imports", () => {
	const source = [
		"// import { ignored } from './a';",
		"/*\nimport { alsoIgnored } from './b';\n*/",
		'import React from "react";',
		'import type { Foo } from "./foo";',
		'import * as bar from "./bar";',
		'import "./side-effect.css";',
		'const lazy = () => import("./lazy");',
		"const url = import.meta.url;",
	].join("\n");
	assert.equal(countStaticImports(source), 4);
});

test("checkImportFanout flags files over cap and honors ratcheted baseline", () => {
	const root = makeTempRepo();
	try {
		writeFileSync(join(root, "apps/web/src/app/clean.tsx"), `${importsBlock(5)}\nexport const a = 1;\n`);
		writeFileSync(join(root, "apps/web/src/app/heavy.tsx"), `${importsBlock(34)}\nexport const b = 2;\n`);
		writeFileSync(join(root, "apps/web/src/app/heavy.test.tsx"), `${importsBlock(45)}\n`);
		writeFileSync(join(root, "apps/web/src/dev/playground.tsx"), `${importsBlock(45)}\n`);

		const first = checkImportFanout(root, { maxImports: 30, baseline: {} });
		assert.equal(first.violations.length, 1);
		assert.equal(first.violations[0].file, "apps/web/src/app/heavy.tsx");
		assert.equal(first.violations[0].count, 34);
		assert.equal(first.violations[0].allowed, 30);

		writeBaseline(root, { "apps/web/src/app/heavy.tsx": 34 });
		const grandfathered = checkImportFanout(root, { maxImports: 30 });
		assert.equal(grandfathered.violations.length, 0);

		writeFileSync(join(root, "apps/web/src/app/heavy.tsx"), `${importsBlock(35)}\nexport const b = 2;\n`);
		const regressed = checkImportFanout(root, { maxImports: 30 });
		assert.equal(regressed.violations.length, 1);
		assert.equal(regressed.violations[0].allowed, 34);
		assert.equal(regressed.violations[0].count, 35);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
