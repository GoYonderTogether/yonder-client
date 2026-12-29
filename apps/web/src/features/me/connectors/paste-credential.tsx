import { IconButton } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ClipboardPaste } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { readClipboardText } from "../../../lib/clipboard.ts";
import { isTauri } from "../../../lib/keychain.ts";
import { currentPlatform, isMacDesktopShell } from "../../../lib/platform.ts";
import { useAppNotice } from "../../shared/notice.tsx";

// WKWebView may deny clipboard access even on an explicit click. Select
// synchronously while we have the gesture, then let the native editor paste.
// The shell only dispatches paste: and never receives the text.
function pasteInAppleEditor(field: HTMLInputElement): Promise<boolean> {
	field.focus();
	field.select();
	return new Promise((resolve) => {
		const finish = (ok: boolean) => {
			clearTimeout(timer);
			field.removeEventListener("input", inserted);
			field.removeEventListener("blur", cancelled);
			delete field.dataset.credentialPaste;
			resolve(ok);
		};
		const inserted = () => finish(true);
		const cancelled = () => finish(true); // Don't steal focus back after leaving the field.
		const timer = setTimeout(() => finish(false), 1800);
		field.dataset.credentialPaste = "";
		field.addEventListener("input", inserted);
		field.addEventListener("blur", cancelled);
		void import("@tauri-apps/api/core")
			.then(({ invoke }) => {
				if (field.isConnected && field.hasAttribute("data-credential-paste"))
					return invoke("paste_connector_credential");
			})
			.catch(() => finish(false));
	});
}

export function PasteCredential({
	inputId,
	disabled,
	normalize,
	onPasteValue,
}: {
	inputId: string;
	disabled?: boolean | undefined;
	normalize?: (text: string) => string;
	onPasteValue?: (text: string) => void;
}) {
	const { t } = useTranslation();
	const notify = useAppNotice();
	const [reading, setReading] = useState(false);
	const label = t("connectors.external.paste");
	async function paste() {
		const field = document.getElementById(inputId);
		if (reading || !(field instanceof HTMLInputElement) || field.disabled || field.readOnly) return;
		const initial = field.value;
		setReading(true);
		try {
			const apple = isTauri() && (isMacDesktopShell() || currentPlatform() === "ios");
			if (apple && (await pasteInAppleEditor(field))) return;
			const raw = apple ? null : await readClipboardText();
			if (!field.isConnected || field.disabled || field.readOnly || field.value !== initial) return;
			const value = raw === null ? "" : normalize ? normalize(raw) : raw;
			if (!value.trim()) {
				field.focus();
				notify({
					key: "credential-paste",
					tone: "warning",
					text: t(raw === null ? "connectors.external.manualPaste" : "connectors.external.emptyClipboard"),
				});
				return;
			}
			if (onPasteValue) onPasteValue(value);
			else {
				field.value = value;
				field.dispatchEvent(new Event("input", { bubbles: true }));
			}
		} finally {
			setReading(false);
		}
	}
	return (
		<IconButton
			type="button"
			size="sm"
			className="-me-[var(--spacing-2)]"
			title={label}
			aria-label={label}
			disabled={disabled || reading}
			onClick={() => void paste()}
		>
			<ClipboardPaste size={ICON_SIZE.sm} aria-hidden />
		</IconButton>
	);
}
