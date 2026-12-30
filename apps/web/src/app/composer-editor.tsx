import { WindowGlyph } from "@yonder/ui-shell";
import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type CompletionBinding, isBindingPresent } from "./completion/bindings.ts";
import { draftMarkdownMarks } from "./completion/draft-markdown.ts";
import { CompletionHighlight } from "./completion/highlight.tsx";
import type { CompletionToken } from "./completion/tokens.ts";
import { mobileComposerLimit, mobileDraftIsMultiline } from "./composer-limit.ts";

const DESKTOP_COMPOSER_MAX_LINES = 11;
const DESKTOP_COMPOSER_MAX_SHARE = 0.4;
const NOT_COMPOSING = () => false;

/** The mirror sizes the field. Only the available space limits how many rows it can show. */
function editorLimit(
	editor: HTMLTextAreaElement,
	dock: HTMLElement | null,
	panel: HTMLElement | null,
	mobile: boolean,
) {
	const style = getComputedStyle(editor);
	const lineHeight = Number.parseFloat(style.lineHeight);
	const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
	if (mobile) {
		const box = editor.closest(".composer-box");
		const chrome = dock && box ? dock.getBoundingClientRect().height - box.getBoundingClientRect().height : 0;
		const chat = panel
			? panel.clientHeight - (panel.querySelector<HTMLElement>("[data-conversation-header]")?.offsetHeight ?? 0)
			: Infinity;
		return mobileComposerLimit({ chat, chrome, textHeight: editor.scrollHeight, padding, lineHeight }).maxHeight;
	}
	let availableHeight = Infinity;
	if (dock && panel) {
		const limit = panel.clientHeight * DESKTOP_COMPOSER_MAX_SHARE;
		const otherHeight = dock.getBoundingClientRect().height - editor.getBoundingClientRect().height;
		const files = dock.querySelector<HTMLElement>(".composer-files");
		if (files) {
			// Reserve a line even when the attachment strip needs its own scrollbar.
			const fileBudget = Math.max(0, limit - otherHeight + files.getBoundingClientRect().height - lineHeight - padding);
			dock.style.setProperty("--composer-file-height-limit", `${fileBudget}px`);
		}
		availableHeight = limit - otherHeight;
	}
	const lines = Math.max(1, Math.min(DESKTOP_COMPOSER_MAX_LINES, Math.floor((availableHeight - padding) / lineHeight)));
	return lines * lineHeight + padding;
}

/** Use the same textarea in and out of the top layer: no draft, cursor or IME handoff. */
export function useComposerEditor(
	input: RefObject<HTMLTextAreaElement | null>,
	draft: string,
	mobile: boolean,
	scope: string,
	hidden: boolean,
	isComposing: () => boolean = NOT_COMPOSING,
) {
	const surface = useRef<HTMLDialogElement>(null);
	const highlight = useRef<HTMLDivElement>(null);
	const inline = useRef<HTMLSpanElement>(null);
	const [multiline, setMultiline] = useState(false);
	const [overflow, setOverflow] = useState(false);
	const fullscreenScope = useRef<string | null>(null);
	const [fullscreen, setFullscreen] = useState(false);

	const syncDraft = useCallback(
		(editor: HTMLTextAreaElement, composing = isComposing()) => {
			const probe = inline.current;
			const mirror = highlight.current;
			// Hard invariant: an empty field is never multiline or overflowing.
			if (!editor.value) {
				setMultiline(false);
				setOverflow(false);
			} else if (probe && !composing) {
				// Pinyin can wrap where the chosen characters fit. Let the field grow vertically,
				// but don't move the toolbar or change the typing column under the active IME.
				const nextMultiline = mobileDraftIsMultiline(probe.scrollHeight, probe.clientHeight);
				setMultiline(nextMultiline);
				setOverflow(nextMultiline && editor.scrollHeight > editor.clientHeight + 1);
			}
			if (mirror && mirror.scrollTop !== editor.scrollTop) mirror.scrollTop = editor.scrollTop;
		},
		[isComposing],
	);

	useLayoutEffect(() => {
		const node = surface.current;
		if (node?.open && fullscreenScope.current !== null && (fullscreenScope.current !== scope || !mobile || hidden)) {
			node.close();
		}
		if (input.current && !hidden) syncDraft(input.current);
	}, [scope, mobile, hidden, input, syncDraft]);

	const finishComposition = useCallback(
		(editor: HTMLTextAreaElement) => {
			if (!inline.current) return;
			// The final input can follow compositionend, or commit the same string (no re-render).
			requestAnimationFrame(() => {
				if (input.current === editor) syncDraft(editor);
			});
		},
		[input, syncDraft],
	);

	useLayoutEffect(() => {
		const editor = input.current;
		const node = surface.current;
		const mirror = highlight.current;
		if (!editor || !node || !mirror || fullscreen || hidden) return;
		const dock = editor.closest<HTMLElement>(mobile ? "[data-mobile-dock]" : "[data-native-composer]");
		const panel = dock?.parentElement ?? null;
		const resize = () => {
			if (!editor.clientWidth) return;
			// Keep subpixel grid widths intact, even when a traditional scrollbar takes space.
			const gutter = editor.offsetWidth - editor.clientWidth;
			mirror.style.marginInlineEnd = gutter ? `${gutter}px` : "";
			const height = editorLimit(editor, dock, panel, mobile);
			node.style.setProperty("--composer-max-height", `${height}px`);
			syncDraft(editor);
		};
		resize();
		const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
		observer?.observe(editor);
		if (dock) observer?.observe(dock);
		if (panel) observer?.observe(panel);
		return () => observer?.disconnect();
	}, [input, mobile, fullscreen, hidden, syncDraft]);

	useLayoutEffect(() => {
		const editor = input.current;
		if (!editor || hidden) return;
		if (!draft && !editor.value) {
			setMultiline(false);
			setOverflow(false);
		}
		// Only follow an edit at the end that actually crossed the bottom of the visible draft.
		if (editor === document.activeElement && editor.selectionStart === draft.length && !isComposing()) {
			const bottom = editor.scrollHeight - editor.clientHeight;
			if (bottom > editor.scrollTop + 1) editor.scrollTop = bottom;
		}
		syncDraft(editor);
	}, [draft, input, hidden, syncDraft, isComposing]);

	function toggle() {
		const node = surface.current;
		const editor = input.current;
		if (!node || !editor) return;
		if (fullscreenScope.current !== null) {
			if (node.dataset.closing) return;
			const duration = Number.parseFloat(getComputedStyle(node).animationDuration) * 1000;
			if (duration > 0 && typeof node.animate === "function") {
				node.dataset.closing = "true";
				const animation = node.animate(
					[
						{ transform: "translateY(0)", opacity: 1 },
						{ transform: "translateY(var(--spacing-6))", opacity: 0 },
					],
					{ duration, easing: "ease-in", fill: "forwards" },
				);
				const close = () => {
					delete node.dataset.closing;
					if (node.open) node.close();
					animation.cancel();
				};
				void animation.finished.then(close, close);
			} else node.close();
			return;
		}
		fullscreenScope.current = scope;
		node.removeAttribute("open");
		node.showModal();
		editor.focus({ preventScroll: true });
		setFullscreen(true);
	}
	const onClose = () => {
		fullscreenScope.current = null;
		surface.current?.setAttribute("open", "");
		setFullscreen(false);
	};
	return { surface, highlight, inline, multiline, overflow, fullscreen, toggle, onClose, finishComposition, syncDraft };
}

export function ComposerEditor({
	editor,
	text,
	bindings,
	token,
	hidden,
	mobile,
	readOnly,
	popup,
	children,
}: {
	editor: ReturnType<typeof useComposerEditor>;
	text: string;
	bindings: readonly CompletionBinding[];
	token: CompletionToken | null;
	hidden: boolean;
	mobile: boolean;
	readOnly: boolean;
	popup: ReactNode;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const markdown = useMemo(() => draftMarkdownMarks(text), [text]);
	const highlighted = Boolean(markdown.length || token || bindings.some((binding) => isBindingPresent(text, binding)));
	return (
		<>
			{mobile && !hidden && !editor.fullscreen ? (
				<span ref={editor.inline} className="composer-inline-probe composer-text-style" aria-hidden="true">
					{text}
					{"\n"}
				</span>
			) : null}
			<div className="composer-editor" hidden={hidden}>
				<dialog
					ref={editor.surface}
					open
					className="composer-input-surface"
					role={editor.fullscreen ? undefined : "presentation"}
					aria-label={editor.fullscreen ? t("chat.textInput") : undefined}
					data-highlighted={highlighted || undefined}
					onClose={editor.onClose}
					onKeyDown={(event) => {
						// Escape belongs to the dialog, not the underlying conversation navigation layer.
						if (editor.fullscreen && event.key === "Escape") event.stopPropagation();
					}}
					onCancel={(event) => {
						event.preventDefault();
						editor.toggle();
					}}
				>
					<div ref={editor.highlight} className="composer-highlight composer-text-style" aria-hidden="true">
						<CompletionHighlight text={text} bindings={bindings} token={token} markdown={markdown} />
					</div>
					{children}
					{mobile && (editor.fullscreen || (editor.multiline && editor.overflow && Boolean(text) && !readOnly)) ? (
						<button
							type="button"
							className="composer-tool composer-fullscreen-toggle"
							aria-label={t(editor.fullscreen ? "chat.collapseComposer" : "chat.expandComposer")}
							aria-expanded={editor.fullscreen}
							onPointerDown={(event) => event.preventDefault()}
							onClick={editor.toggle}
						>
							<WindowGlyph kind={editor.fullscreen ? "restore" : "expand"} />
						</button>
					) : null}
					{popup}
				</dialog>
			</div>
		</>
	);
}
