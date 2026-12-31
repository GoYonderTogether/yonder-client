import { Button, TextArea } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TextCopyDialog } from "../forward-message-dialog.tsx";
/** Read only the visible copy, never source links, metadata or hidden nodes. */
export function excerptBody(body: HTMLElement | null | undefined) {
	// biome-ignore lint/performance/useDomNodeTextContent: Sending textContent would include hidden source data.
	return body?.getClientRects().length ? body.innerText.trim() : "";
}
export function ShareExcerpt({ text, onClose }: { text: string; onClose: () => void }) {
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const [range, setRange] = useState("");
	const [chosen, setChosen] = useState("");
	const editor = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = editor.current?.querySelector("textarea");
		if (!el) return;
		function read() {
			if (el) setRange(el.value.slice(el.selectionStart, el.selectionEnd));
		}
		el.addEventListener("select", read);
		el.addEventListener("selectionchange", read);
		return () => {
			el.removeEventListener("select", read);
			el.removeEventListener("selectionchange", read);
		};
	}, []);
	if (chosen) return <TextCopyDialog title={t("chat.shareExcerpt")} body={chosen} onClose={onClose} />;
	return (
		<Overlay
			open
			mode={mode}
			size="landscape"
			title={t("chat.shareExcerpt")}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
			onClose={onClose}
			footer={
				<>
					<Button onClick={onClose}>{t("app.cancel")}</Button>
					<Button variant="primary" disabled={!range.trim()} onClick={() => setChosen(range)}>
						{t("chat.chooseRecipient")}
					</Button>
				</>
			}
		>
			<div ref={editor} className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
				<div className="flex items-center justify-between gap-[var(--spacing-2)]">
					<p className="text-caption text-[var(--color-text-secondary)]">{t("chat.excerptHint")}</p>
					<Button
						className="shrink-0"
						size="sm"
						variant="ghost"
						onClick={() => {
							const field = editor.current?.querySelector("textarea");
							field?.focus();
							field?.select();
							setRange(text);
						}}
					>
						{t("chat.chooseAllText")}
					</Button>
				</div>
				<TextArea readOnly rows={9} aria-label={t("chat.excerptBody")} value={text} />
			</div>
		</Overlay>
	);
}
