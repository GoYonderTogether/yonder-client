import type { TFunction } from "i18next";
import { describe, expect, test } from "vitest";
import { runtimeLabel } from "./items-row.tsx";

const t = ((key: string, options?: Record<string, unknown>) =>
	`${key}:${JSON.stringify(options ?? {})}`) as unknown as TFunction;

describe("runtimeLabel", () => {
	test("says just started under a minute", () => {
		expect(runtimeLabel(59, t)).toBe("tasks.itemRuntimeStarting:{}");
	});

	test("counts whole minutes under an hour", () => {
		expect(runtimeLabel(5 * 60 + 40, t)).toContain('"duration":"tasks.itemDurationMinutes:{\\"minutes\\":5}"');
	});

	test("splits hours and minutes", () => {
		expect(runtimeLabel(81 * 60 + 22, t)).toContain('tasks.itemDurationHours:{\\"hours\\":1,\\"minutes\\":21}');
	});
});
