/**
 * The one clipboard write for the whole app: message copy, code blocks, invite codes and anything
 * added later go through here, so success and failure behave the same everywhere. Callers only
 * decide what to say; they never talk to `navigator.clipboard` directly.
 *
 * Returns `true` when the text reached the clipboard, `false` when the browser refused (no secure
 * context, permission denied, or a `writeText` that does not exist). `fallback: true` retries through
 * the selection copy that embedded webviews still honour; user content (messages, codes) always
 * passes it, the landing page's own URL does not.
 */
export async function copyText(text: string, options: { fallback?: boolean } = {}): Promise<boolean> {
	const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
	if (clipboard?.writeText) {
		try {
			await clipboard.writeText(text);
			return true;
		} catch {
			// A denied or unsupported API falls through to the selection copy below.
		}
	}
	return options.fallback === true && copyWithSelection(text);
}

/**
 * The one clipboard read for the whole app: returns the clipboard string, or `null` when the
 * browser refuses (no secure context, permission denied, or unsupported `readText`).
 */
export async function readClipboardText(): Promise<string | null> {
	const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
	if (!clipboard?.readText) return null;
	try {
		return await clipboard.readText();
	} catch {
		return null;
	}
}

/**
 * The pre-clipboard copy: put the text in an off-screen field, select it, and let `execCommand`
 * copy it. Embedded webviews (WeChat, some Android shells) expose `navigator.clipboard` but refuse
 * it; this is the only route that still works there. Restores focus and scroll afterwards.
 */
function copyWithSelection(text: string): boolean {
	if (typeof document === "undefined") return false;
	const active = document.activeElement;
	const scrollX = window.scrollX;
	const scrollY = window.scrollY;
	const field = document.createElement("textarea");
	field.value = text;
	field.setAttribute("readonly", "");
	field.style.position = "fixed";
	field.style.inset = "0 auto auto 0";
	field.style.opacity = "0";
	document.body.appendChild(field);
	try {
		field.select();
		return document.execCommand("copy");
	} catch {
		return false;
	} finally {
		field.remove();
		window.scrollTo(scrollX, scrollY);
		if (active instanceof HTMLElement) active.focus({ preventScroll: true });
	}
}
