// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { describe, expect, test, vi } from "vitest";
import { findUnambiguousPersonSpans, renderPersonTextSpans } from "./person-linked-text.tsx";

const DAO = "ent_01JH7B8A9C2D3E4F5G6H7J8K9M";
const LIN = "ent_01JH7B8A9C2D3E4F5G6H7J8K9N";
const Z1 = "ent_01JH7B8A9C2D3E4F5G6H7J8K9A";
const Z2 = "ent_01JH7B8A9C2D3E4F5G6H7J8K9B";
const ALICE = "ent_01JH7B8A9C2D3E4F5G6H7J8K9C";

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useEntityProfile: (id: string) => ({
		data: {
			id,
			type: "person",
			name: id === DAO ? "刀哥" : "林默",
			path: null,
			avatar: { kind: "initial" },
		},
	}),
}));

describe("findUnambiguousPersonSpans", () => {
	const people = [
		{ id: DAO, name: "刀哥" },
		{ id: LIN, name: "林默" },
		{ id: Z1, name: "张伟" },
		{ id: Z2, name: "张伟" },
		{ id: "ent_01JH7B8A9C2D3E4F5G6H7J8K9D", name: "王" },
		{ id: ALICE, name: "Alice" },
	];

	test("matches unambiguous names using Unicode code points and skips homonyms, 1-char names, URLs, emails, and code", () => {
		const text =
			"🙂今天和刀哥、张伟、王、Alice 讨论了 `刀哥` https://example.com/刀哥 还有 alice@example.com 和 AliceSmith，下周找林默。";
		const spans = findUnambiguousPersonSpans(text, people);
		expect(spans.map((s) => [s.quote, s.entityId, s.state])).toEqual([
			["刀哥", DAO, "suggested"],
			["Alice", ALICE, "suggested"],
			["林默", LIN, "suggested"],
		]);
		const chars = Array.from(text);
		for (const span of spans) {
			expect(chars.slice(span.start, span.end).join("")).toBe(span.quote);
		}
	});

	test("respects excludeIds and skips overlapping spans on render", () => {
		const text = "和刀哥与林默聊了聊";
		const spans = findUnambiguousPersonSpans(text, people, new Set([DAO]));
		expect(spans.map((s) => s.quote)).toEqual(["林默"]);

		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={client}>
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<MemoryRouter>
						<div>
							{renderPersonTextSpans("🙂刀哥找林默", [
								{ start: 1, end: 3, quote: "刀哥", entityId: DAO, state: "confirmed" },
								{ start: 2, end: 4, quote: "哥找", entityId: LIN, state: "suggested" },
								{ start: 4, end: 6, quote: "林默", entityId: LIN, state: "suggested" },
							])}
						</div>
					</MemoryRouter>
				</I18nextProvider>
			</QueryClientProvider>,
		);
		expect(screen.getByRole("button", { name: "打开 刀哥" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "打开 林默" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "打开 哥找" })).toBeNull();
	});
});
