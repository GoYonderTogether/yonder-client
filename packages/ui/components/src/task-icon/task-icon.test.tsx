// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { TASK_ICONS } from "@yonder/protocol";
import { expect, test } from "vitest";
import { TaskIcon } from "./task-icon.tsx";

test("task topics choose a stable style and an explicit topic overrides the title", () => {
	const { container } = render(
		<>
			<TaskIcon title="旅行" iconId="mail" />
			<TaskIcon title="旅行" />
			<TaskIcon title="画画灵感" />
			<TaskIcon title="遛狗" />
		</>,
	);
	expect([...container.querySelectorAll("img")].map((img) => img.dataset.taskStyle)).toEqual([
		"line",
		"geo",
		"soft",
		"sticker",
	]);
});

test("every topic renders a distinct local SVG in every variant", () => {
	const variants = ["line", "geo", "soft", "sticker"] as const;
	const { container } = render(
		variants.flatMap((variant) =>
			TASK_ICONS.map(({ id }) => <TaskIcon key={variant + id} title="" iconId={id} variant={variant} />),
		),
	);
	const icons = container.querySelectorAll("img");
	expect(icons).toHaveLength(variants.length * TASK_ICONS.length);
	for (const img of icons) {
		const path = `/task-icons/${img.dataset.taskStyle}/${img.dataset.taskIcon}.svg`;
		expect(img.getAttribute("src"), path).toContain(path);
		expect(img).toHaveAttribute("alt", "");
	}
	expect(new Set([...icons].map((img) => img.src)).size).toBe(icons.length);
});

test.each([
	["会面安排", undefined, "calendar"],
	["跟进会面地点", undefined, "calendar"],
	["核对会面安排（测试）", undefined, "checklist"],
	["会面清单", undefined, "checklist"],
	["会面录音", undefined, "recording"],
	["会面安排", "checklist", "checklist"],
	["会面安排", "mail", "mail"],
] as const)("soft meeting icon for %s with explicit topic %s", (title, iconId, expected) => {
	const { container } = render(<TaskIcon title={title} iconId={iconId} variant="soft" />);
	expect(container.querySelector("img")?.getAttribute("src")).toContain(`/task-icons/soft/${expected}.svg`);
});
