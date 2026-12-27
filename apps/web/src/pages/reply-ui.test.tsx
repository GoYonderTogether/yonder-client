// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import type { CachedMessage } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { ConversationMessageBody } from "./conversation-message-body.tsx";
import { ignoreMessagePart } from "./message-press-target.ts";
import ReplyUI from "./reply-ui.tsx";

const replyUI = {
	version: 1 as const,
	spec: {
		root: "recipe",
		state: { count: 7 },
		elements: {
			recipe: { type: "Col", children: ["count", "flour"] },
			count: {
				type: "Slider",
				props: { label: "Count", min: 1, max: 24, step: 1, defaultValue: { $bindState: "/count" } },
			},
			flour: { type: "Fact", props: { label: "Flour (g)", value: { $calc: `\${/count} * 60` } } },
		},
	},
};

function bubble(extra: Partial<CachedMessage> = {}) {
	const message: CachedMessage = {
		id: "one",
		conversationId: "chat",
		senderId: "assistant",
		senderKind: "bot",
		type: "text",
		body: "seven servings",
		streaming: false,
		attachments: [],
		replyToId: null,
		createdAt: "2026-01-01T00:00:00Z",
		editedAt: null,
		version: 1 as const,
		replyUI,
		...extra,
	};
	return (
		<I18nextProvider i18n={createI18n("en")}>
			<div className="message-bubble">
				<ConversationMessageBody
					message={message}
					self={false}
					sharedConversation={false}
					deviceFiles={false}
					sourceMessages={undefined}
					collapse
				/>
			</div>
		</I18nextProvider>
	);
}

test("inline slider updates the fact locally without duplicating or collapsing the reply", async () => {
	const view = render(bubble());
	const slider = await view.findByRole("slider", { name: "Count" });
	expect(view.queryByText("seven servings")).toBeNull();
	expect(slider.closest(".long-message-body")).toBeNull();
	expect(ignoreMessagePart(slider, true)).toBe(true);
	expect(ignoreMessagePart(view.getByText("Count"), true)).toBe(true);
	expect(ignoreMessagePart(view.getByText("420"), true)).toBe(false);
	fireEvent.input(slider, { target: { value: "10" } });
	expect(view.getByText("600")).toBeTruthy();
	fireEvent.click(view.getByRole("button", { name: "Count +" }));
	expect(view.getByText("660")).toBeTruthy();
	fireEvent.click(view.getByRole("button", { name: "Count -" }));
	expect(view.getByText("600")).toBeTruthy();
	view.rerender(bubble({ id: "two" }));
	expect(view.getByText("420")).toBeTruthy();
	view.rerender(bubble({ senderKind: "person" }));
	expect(view.queryByRole("slider")).toBeNull();
	expect(view.getByText("seven servings")).toBeTruthy();
	view.rerender(bubble({ streaming: true }));
	expect(view.queryByRole("slider")).toBeNull();
});

test("uses the library's local sort and chart without actions", () => {
	const value = {
		version: 1 as const,
		spec: {
			root: "report",
			elements: {
				report: { type: "Col", children: ["chart", "table"] },
				chart: { type: "Chart", props: { variant: "line", data: [{ value: 3 }, { value: 1 }] } },
				table: {
					type: "Table",
					props: {
						columns: [{ label: "Day" }, { label: "Total" }],
						rows: [
							["Mon", 3],
							["Tue", 1],
						],
						sortable: true,
					},
				},
			},
		},
	};
	const view = render(<ReplyUI value={value} fallback="plain" />);
	expect(view.getByRole("img")).toBeTruthy();
	const sort = view.getByRole("button", { name: "Total" });
	expect(ignoreMessagePart(sort, true)).toBe(true);
	fireEvent.click(sort);
	expect(view.getAllByRole("cell")[0]?.textContent).toBe("Tue");
	expect(view.queryByRole("button", { name: /自动换行|Wrap to fit/ })).toBeNull();
});

test("multi-column tables reuse the icon-only wrap toggle to switch scroll and wrap", () => {
	const value = {
		version: 1 as const,
		spec: {
			root: "t",
			elements: {
				t: {
					type: "Table",
					props: {
						columns: [{ label: "方向" }, { label: "价值" }, { label: "难点" }],
						rows: [["上下文层", "跨天接着干", "冷启动与纠错"]],
					},
				},
			},
		},
	};
	const view = render(<ReplyUI value={value} fallback="plain" />);
	const toggle = view.getByRole("button", { name: /自动换行|Wrap to fit/ });
	expect(ignoreMessagePart(toggle, true)).toBe(true);
	expect(toggle.getAttribute("aria-pressed")).toBe("false");
	expect(toggle.closest("[data-aui='table-wrap']")?.getAttribute("data-aui-table-wrapped")).toBeNull();
	fireEvent.click(toggle);
	expect(toggle.getAttribute("aria-pressed")).toBe("true");
	expect(toggle.closest("[data-aui='table-wrap']")?.getAttribute("data-aui-table-wrapped")).toBe("true");
});

test.each([
	{ type: "Image", props: { src: "https://example.org/img" } },
	{ type: "Text", props: { value: "link" }, on: { click: { action: "open" } } },
	{ type: "Fact", props: { label: "Total", value: { $calc: `\${/count} * +` } } },
])("rejects unsupported or invalid elements before rendering: $type", (element) => {
	const value = { version: 1, spec: { root: "answer", state: { count: 1 }, elements: { answer: element } } };
	const view = render(<ReplyUI value={value} fallback="plain" />);
	expect(view.container.innerHTML).toBe("plain");
});
