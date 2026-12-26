import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileIcons } from "@yonder/ui-components/file-icons";
import { generateFileIcons } from "../styles/generate-tokens.mjs";

test("mini-program and desktop ship identical full-color file artwork", async () => {
	const generated = await generateFileIcons();
	const shipped = readFileSync(new URL("../styles/file-icons.scss", import.meta.url), "utf8");
	const compact = (css) => css.replace(/\s/g, "");
	assert.equal(compact(generated), compact(shipped));
	for (const [kind, src] of Object.entries(fileIcons)) {
		const svg = readFileSync(new URL(src), "utf8");
		assert.match(svg, /viewBox="[-0-9.]+ 0 48 48"/);
		assert.match(svg, /fill="#[a-fA-F0-9]{6}"/);
		assert.ok(
			generated.includes(
				`.mini-file-glyph-${kind} { --glyph: url("data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}")`,
			),
		);
	}
});
