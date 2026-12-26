// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { highlightMessageExcerpt, revealMessageExcerpt } from "./message-jump-target.ts";

function CollapsedBubble() {
	const [expanded, setExpanded] = useState(false);
	return (
		<div className="message-bubble">
			<div className="message-content">
				<p>前文引用前文</p>
				<p>
					再看<strong>最后</strong>一句。
				</p>
			</div>
			<div data-long-message-control>
				<button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
					展开
				</button>
			</div>
		</div>
	);
}

test("only a unique inline excerpt opens the collapsed content and resolves the rendered range", () => {
	const view = render(<CollapsedBubble />);
	const target = view.container.querySelector<HTMLElement>(".message-bubble");
	if (!target) throw new Error("missing bubble");
	const button = view.getByRole("button");
	for (const excerpt of [undefined, "", "前文", "前文再看", "已修改"]) {
		expect(revealMessageExcerpt(target, excerpt)).toBeUndefined();
		expect(button).toHaveAttribute("aria-expanded", "false");
	}
	act(() => {
		expect(revealMessageExcerpt(target, "看最后一")?.toString()).toBe("看最后一");
		expect(button).toHaveAttribute("aria-expanded", "true");
	});
	expect(revealMessageExcerpt(target, "最后")?.toString()).toBe("最后");
	expect(button).toHaveAttribute("aria-expanded", "true");
});

test("temporary excerpt marks leave the user's selection and other highlights intact", () => {
	const selection = document.getSelection();
	const text = document.createTextNode("前文和引用");
	document.body.append(text);
	selection?.setBaseAndExtent(text, 0, text, 2);
	const range = document.createRange();
	range.setStart(text, 3);
	range.setEnd(text, 5);
	const highlights = new Map([["bubble-excerpt", new Set<Range>()]]);
	vi.stubGlobal("Highlight", Set);
	vi.stubGlobal("CSS", { highlights });
	try {
		const clear = highlightMessageExcerpt(range);
		expect(highlights.get("message-jump-excerpt")?.has(range)).toBe(true);
		clear?.();
		expect([...highlights.keys()]).toEqual(["bubble-excerpt"]);
		expect(selection?.toString()).toBe("前文");
	} finally {
		text.remove();
		vi.unstubAllGlobals();
	}
});
