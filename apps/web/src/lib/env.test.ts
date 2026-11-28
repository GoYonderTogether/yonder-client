import { expect, test } from "vitest";
import { envProgress } from "./env.ts";

test("progress counts finished components as done and downloading ones by their own share", () => {
	expect(
		envProgress({
			state: "preparing",
			components: [
				{ name: "a", status: "ok" },
				{ name: "b", status: "downloading", progress: 0.5 },
				{ name: "c", status: "missing", progress: 0 },
				{ name: "d", status: "missing", progress: 0 },
			],
		}),
	).toBe(38);
});

test("progress is unknown when nothing reports a share", () => {
	expect(envProgress({ state: "preparing", components: [] })).toBeNull();
	expect(envProgress({ state: "preparing", components: [{ name: "a", status: "missing" }] })).toBeNull();
});
