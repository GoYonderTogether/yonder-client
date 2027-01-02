// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { EntityProfile } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { EntityLink, EntityText, entityIdOf } from "./memory-entity-link.tsx";
import { entry } from "./memory-timeline-fixture.ts";
import { EventTitle, TimelineHostProvider } from "./timeline/timeline-step.tsx";

const data = vi.hoisted(() => ({ profile: undefined as EntityProfile | undefined, error: null as Error | null }));
vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		useEntityProfile: () => ({ data: data.profile, error: data.error, isPending: false }),
	};
});
let path = "";
function Where() {
	path = useLocation().pathname;
	return null;
}

function show(node: React.ReactNode) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={["/memory"]}>
				{node}
				<Where />
			</MemoryRouter>
		</I18nextProvider>,
	);
}

beforeEach(() => {
	data.profile = undefined;
	data.error = null;
	path = "";
});

test("a timeline card opens the native entity profile from its reference", () => {
	data.profile = {
		id: "ent_0123456789ABCDEFGHJKMNPQRS",
		type: "person",
		name: "Avery",
		path: "/people/Avery.md",
		avatar: { kind: "initial" },
	};
	const onEvent = vi.fn();
	const item = entry("meeting", "line", "With Avery", {
		entities: [{ id: data.profile.id, name: "Avery", type: "person" }],
	});
	const { container } = show(
		<TimelineHostProvider value={{ photos: () => ({ nodes: [], total: 0 }), onEvent }}>
			<EventTitle event={{ headline: item.title, entry: item, steps: [] }} />
		</TimelineHostProvider>,
	);
	expect(container.querySelector("button button")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Open Avery" }));
	expect(onEvent).not.toHaveBeenCalled();
	expect(path).toBe(`/memory/files/${encodeURIComponent("/people/Avery.md")}`);
});

test("only a well-formed entity target is an entity link", () => {
	expect(entityIdOf("entity:ent_0123456789ABCDEFGHJKMNPQRS")).toBe("ent_0123456789ABCDEFGHJKMNPQRS");
	expect(entityIdOf(" entity:ent_0123456789ABCDEFGHJKMNPQRS ")).toBe("ent_0123456789ABCDEFGHJKMNPQRS");
	expect(entityIdOf("mem_0123456789ABCDEFGHJKMNPQRS")).toBeNull();
	expect(entityIdOf("entity:ent_short")).toBeNull();
	expect(entityIdOf("/people/刀哥.md")).toBeNull();
});

test("without a profile page the link still opens the standalone person detail route", () => {
	show(<EntityLink id="ent_0123456789ABCDEFGHJKMNPQRS" text="刀哥" />);
	fireEvent.click(screen.getByRole("button", { name: "Open 刀哥" }));
	expect(path).toBe("/memory/people/ent_0123456789ABCDEFGHJKMNPQRS");
});

test("entity links display the current canonical name after a rename", () => {
	const id = "ent_0123456789ABCDEFGHJKMNPQRS";
	data.profile = { id, type: "person", name: "吴冰琪", path: "/people/吴冰琪.md", avatar: { kind: "initial" } };
	show(<EntityLink id={id} text="吴冰奇" />);
	expect(screen.getByRole("button", { name: "Open 吴冰琪" })).toHaveTextContent("吴冰琪");
});

test("preferText preserves the original wording for verbatim quotes", () => {
	const id = "ent_0123456789ABCDEFGHJKMNPQRS";
	data.profile = { id, type: "person", name: "吴冰琪", path: "/people/吴冰琪.md", avatar: { kind: "initial" } };
	show(<EntityText text="吴冰奇发了消息" entities={[{ id, name: "吴冰奇", type: "person" }]} preferText />);
	expect(screen.getByRole("button", { name: "Open 吴冰奇" })).toHaveTextContent("吴冰奇");
});

test("inline mentions preserve wording, skip ambiguous names, substrings and URLs", () => {
	const id = "ent_0123456789ABCDEFGHJKMNPQRS";
	data.profile = { id, type: "person", name: "Avery", path: "/people/Avery.md", avatar: { kind: "initial" } };
	const text = "Ann met Lee and Anna. https://example.org/Ann";
	const { container } = show(
		<EntityText
			text={text}
			entities={[
				{ name: "Ann", id, type: "person" },
				{ name: "Lee", id, type: "person" },
				{ name: "Lee", id: "ent_0123456789ABCDEFGHJKMNPQRT", type: "person" },
			]}
		/>,
	);
	expect(container.textContent).toBe(text);
	expect(screen.getAllByRole("button")).toHaveLength(1);
	expect(screen.getByRole("button")).toHaveTextContent("Ann");
	expect(container.querySelector("img,svg")).toBeNull();
});

test("a source tag opens independently of the title, while quotations keep the exact wording", () => {
	const thread = "codex://threads/12345678-1234-1234-1234-123456789abc";
	const headline = `Review ${thread}.`;
	const onEvent = vi.fn();
	const { container } = show(
		<TimelineHostProvider value={{ photos: () => ({ nodes: [], total: 0 }), onEvent }}>
			<EventTitle event={{ headline, steps: [] }} />
			<blockquote>
				<EntityText text={headline} preferText sourceUrl="https://example.org/quote" />
			</blockquote>
			<p>
				<EntityText text={`[Not a source](${thread}?unsafe) and [${thread}](https://example.org)`} />
			</p>
		</TimelineHostProvider>,
	);
	const link = screen.getByRole("link", { name: "Codex" });
	link.addEventListener("click", (event) => event.preventDefault());
	fireEvent.click(link);
	expect(onEvent).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button"));
	expect(onEvent).toHaveBeenCalledOnce();
	expect(container.querySelector("h3")?.textContent).toBe("Review Codex.");
	expect(container.querySelector("blockquote")?.textContent).toBe(headline);
	expect(container.querySelector("blockquote a")).toHaveAttribute("href", "https://example.org/quote");
	expect(container.querySelectorAll("[data-source-tag]")).toHaveLength(1);
	expect(container.querySelector("a a, button a")).toBeNull();
});
