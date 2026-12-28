import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(new URL("../../.github/workflows/promote-stable.yml", import.meta.url), "utf8");
const promote = workflow.split("\n  ios:")[0];
const steps = promote.split("\n      - name: ").slice(1);

test("stable defaults to full promotion, and Web-only keeps the full candidate checks", () => {
	assert.match(workflow, / {6}web_only:\n[^\n]+\n {8}required: false\n {8}default: false\n {8}type: boolean/);
	assert.match(promote, / {4}if: github.ref == 'refs\/heads\/main'/);
	assert.match(steps[0], /commits\/\$TAG[\s\S]*compare\/\$sha\.\.\.main[\s\S]*gh release view/);
	assert.match(steps[0], /aarch64\.dmg.*x64-setup\.exe.*yonder-android\.apk[\s\S]*ci-status\.mjs --sha "\$sha"/);
	assert.match(steps[0], /WEB_RELEASE=\$version-\${sha:0:12\}/);
	assert.match(steps[1], /printf 'check .*"\$WEB_RELEASE" \| ssh/);
	assert.match(steps[2], /promote-native\.mjs/);
	assert.match(steps[3], /printf 'promote .*"\$WEB_RELEASE" \| ssh/);
	assert.match(steps[4], /gh release edit .*--latest/);
	assert.deepEqual(
		steps.map((step) => step.match(/^ {8}if: (.+)$/m)?.[1].replace(/^\$\{\{ (.+) \}\}$/, "$1")),
		[undefined, undefined, "!inputs.web_only", undefined, "!inputs.web_only"],
	);
});

test("Web-only skips both iOS and review even if an upload receipt already exists", () => {
	assert.match(
		workflow,
		/ {2}ios:\n {4}needs: promote\n {4}if: \$\{\{ !inputs\.web_only && needs\.promote\.outputs\.uploaded == 'false' \}\}/,
	);
	assert.match(
		workflow,
		/ {2}beta-review:\n {4}needs: \[promote, ios\]\n {4}if: >-\n {6}!inputs\.web_only && !cancelled\(\) && needs\.promote\.result == 'success' &&\n {6}\(needs\.ios\.result == 'success' \|\| \(needs\.ios\.result == 'skipped' && needs\.promote\.outputs\.uploaded == 'true'\)\)/,
	);
});
