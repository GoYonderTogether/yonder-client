// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { parseMessage } from "@yonder/chat-presentation";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { sourceTarget } from "../lib/source-target.ts";
import { MessageContent } from "./message-content.tsx";
import { ProductReference } from "./product-reference.tsx";

const id = "12345678-1234-1234-1234-123456789abc";
const codex = `codex://threads/${id}`;
const chat = `https://chatgpt.com/c/${id}`;
const claude = `https://claude.ai/chat/${id}`;
const i18n = createI18n("en");

test("conversation links require an exact route and reject rewritten or ambiguous destinations", () => {
	for (const target of [
		`https://chatgpt.com.evil.example/c/${id}`,
		`https://example.org@chatgpt.com/c/${id}`,
		`https://chatgpt.com:443/c/${id}`,
		`https://chatgpt.com/x/../c/${id}`,
		`http://claude.ai/chat/${id}`,
		`https://claude.ai/chat/%2F${id}`,
		`${claude}?next=secret`,
		`${chat}#extra`,
		`${chat}\n`,
		"https://claude.ai/new",
		`codex://threads.evil.example/${id}`,
		`codex://user@threads/${id}`,
		`${codex}/`,
		`${codex}?next=x`,
		`codex://other/${id}`,
		`antigravity://message/${id}`,
		`javascript:${codex}`,
		"codex://threads/not-an-id",
	])
		expect(sourceTarget(target), target).toBeNull();
});

test("chat and direct product references keep the exact destination out of the title", () => {
	const body = `[Review](${codex})，${chat}。还有 ${claude}，以及 ${codex}。`;
	const { container, getByRole } = render(
		<I18nextProvider i18n={i18n}>
			<MessageContent fromPerson body={body} />
			<ProductReference href={`${claude}/`} label={id} />
		</I18nextProvider>,
	);
	expect(getByRole("link", { name: "Codex · Review" })).toHaveAttribute("href", codex);
	expect([...container.querySelectorAll("a[data-source-tag]")].map((a) => a.getAttribute("href"))).toEqual([
		codex,
		chat,
		claude,
		codex,
		`${claude}/`,
	]);
	expect(container.textContent).toContain("。还有 ");
	expect(container.textContent).not.toContain(id);
	expect(container.querySelector(`[title*="${id}"]`)).toBeNull();
	expect(container.querySelector("a a")).toBeNull();
});

test("incomplete, public and search-only messages cannot activate private citations", () => {
	const body = `${codex} [brief](${chat}) ${claude}`;
	const { container } = render(
		<I18nextProvider i18n={i18n}>
			<MessageContent body={body} streaming />
			<MessageContent body={body} sharedSources={new Map()} />
			<MessageContent body={body} searchPreview={{ nodes: parseMessage(body), highlight: (_, text) => text }} />
		</I18nextProvider>,
	);
	expect(container.querySelector("a,button")).toBeNull();
	expect(container.textContent).not.toContain(id);
});

test("code, unsupported protocols and unrelated links do not turn into AI references", () => {
	const body = [
		`\`${codex}\``,
		`[Codex](${codex}?action=other)`,
		`[Antigravity](antigravity://message/${id})`,
		`[Bad](untrusted://open/${id})`,
		`[${codex}](https://example.org)`,
		`[Claude](https://claude.ai.evil.example/chat/${id})`,
	].join(" ");
	const { container } = render(<MessageContent body={body} />);
	expect(container.querySelector("[data-source-tag]")).toBeNull();
	expect(container.querySelector("code")).toHaveTextContent(codex);
	expect([...container.querySelectorAll("a")].every((link) => link.protocol === "https:")).toBe(true);
});
