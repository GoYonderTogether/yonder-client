import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["apps/**/src/**/*.test.{ts,tsx}", "packages/**/src/**/*.test.{ts,tsx}", "tools/**/*.test.mjs"],
		exclude: [
			"apps/miniprogram/**",
			"**/node_modules/**",
			"**/dist/**",
			"tools/check-public-boundary.test.mjs",
			"tools/check-ci-parity.test.mjs",
			// Executed by node --test in test:tools, just like the two checks above.
			"tools/check-architecture-map.test.mjs",
			"tools/check-import-fanout.test.mjs",
			"tools/check-sibling-protocol.test.mjs",
		],
		setupFiles: ["test/setup-dom.ts"],
		maxWorkers: 4,
		testTimeout: 20000,
	},
});
