// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "vitest";
import { Avatar } from "./avatar.tsx";
import { PERSON_PRESETS, personPreset } from "./person-presets.ts";

test("the same member keeps their default portrait across clients and name changes", () => {
	expect(new Set(PERSON_PRESETS).size).toBe(6);
	expect(personPreset("member-03")).toMatch(/coral\.png$/);
	const view = render(<Avatar name="Jia" memberId="member-03" />);
	const portrait = () => view.container.querySelector("img")?.getAttribute("src");
	expect(portrait()).toBe(PERSON_PRESETS[0]);
	view.rerender(<Avatar name="嘉" memberId="member-03" />);
	expect(portrait()).toBe(PERSON_PRESETS[0]);
	view.rerender(<Avatar name="嘉" memberId="member-04" />);
	expect(portrait()).toBe(PERSON_PRESETS[1]);
});

test("only a known person without an upload gets a preset", () => {
	const view = render(
		<>
			<Avatar name="Me" memberId="me" />
			<Avatar name="Other" memberId="friend" src="/photo.png" />
			<Avatar name="External" />
			<Avatar name="Bot" memberId="bot" kind="bot" />
		</>,
	);
	const images = view.container.querySelectorAll("img");
	expect(images).toHaveLength(2);
	expect(images[0]?.getAttribute("src")).toBe(personPreset("me"));
	expect(images[1]?.getAttribute("src")).toBe("/photo.png");
	expect(view.container.textContent).toContain("E");
	expect(view.container.querySelector("svg")).not.toBeNull();
});

test.each([undefined, "/custom.png"])("a broken portrait still shows the initial (%s)", (src) => {
	const view = render(<Avatar name="Jia" memberId="member" src={src} />);
	const image = view.container.querySelector("img") as HTMLImageElement;
	fireEvent.load(image);
	expect(view.container.textContent).toBe("");
	fireEvent.error(image);
	expect(view.container.textContent).toBe("J");
	expect(image.getAttribute("src")).toBe(src ?? personPreset("member"));
});
