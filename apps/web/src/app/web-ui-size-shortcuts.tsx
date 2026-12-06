import { Button, IconButton } from "@yonder/ui-components";
import { readUISizeChoice, useData, useTheme } from "@yonder/ui-data";
import { DEFAULT_UI_SIZE, ICON_SIZE, UI_SIZE_CHOICES, UI_SIZE_SCALE } from "@yonder/ui-tokens";
import { Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../lib/keychain.ts";

const NOTICE_MS = 3000;

export function WebUiSizeShortcuts() {
	const { storage } = useData();
	const { size, setSize } = useTheme();
	const { t, i18n } = useTranslation();
	const [shown, setShown] = useState(false);
	const hide = useRef<number | undefined>(undefined);
	const change = useCallback(
		(delta: -1 | 1 | "reset") => {
			const current = readUISizeChoice(storage);
			const next = delta === "reset" ? DEFAULT_UI_SIZE : UI_SIZE_CHOICES[UI_SIZE_CHOICES.indexOf(current) + delta];
			if (next && next !== current) setSize(next);
			window.clearTimeout(hide.current);
			setShown(true);
			hide.current = window.setTimeout(() => setShown(false), NOTICE_MS);
		},
		[storage, setSize],
	);
	useEffect(() => {
		if (isTauri()) return;
		const onKey = (event: KeyboardEvent) => {
			if (!event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.defaultPrevented) return;
			const delta = event.key === "+" || event.key === "=" ? 1 : event.key === "-" ? -1 : 0;
			if (delta === 0) return;
			// Consume the shortcut at the limits too, instead of switching to browser zoom.
			event.preventDefault();
			change(delta);
		};
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.clearTimeout(hide.current);
		};
	}, [change]);
	if (!shown) return null;
	const index = UI_SIZE_CHOICES.indexOf(size);
	const percent = new Intl.NumberFormat(i18n.resolvedLanguage, { style: "percent" }).format(
		UI_SIZE_SCALE[size] / UI_SIZE_SCALE[DEFAULT_UI_SIZE],
	);
	return (
		<section
			aria-label={t("common.uiSize.title")}
			data-web-ui-size-notice
			className="fixed end-[max(var(--spacing-3),env(safe-area-inset-right))] top-[max(var(--spacing-3),env(safe-area-inset-top))] z-[var(--z-toast)] flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-raised)] p-[var(--spacing-1)] shadow-[var(--shadow-md)]"
			onMouseDown={(event) => event.preventDefault()}
		>
			<output
				className="px-[var(--spacing-2)] font-semibold text-[var(--color-text-primary)] tabular-nums"
				aria-label={t("common.uiSize.title")}
			>
				{percent}
			</output>
			<IconButton
				size="sm"
				className="rounded-full"
				aria-label={t("common.uiSize.smaller")}
				title={t("common.uiSize.smaller")}
				disabled={index === 0}
				onClick={() => change(-1)}
			>
				<Minus size={ICON_SIZE.sm} aria-hidden="true" />
			</IconButton>
			<IconButton
				size="sm"
				className="rounded-full"
				aria-label={t("common.uiSize.larger")}
				title={t("common.uiSize.larger")}
				disabled={index === UI_SIZE_CHOICES.length - 1}
				onClick={() => change(1)}
			>
				<Plus size={ICON_SIZE.sm} aria-hidden="true" />
			</IconButton>
			<span className="border-s border-[var(--color-border-subtle)] ps-[var(--spacing-1)]">
				<Button
					size="sm"
					variant="ghost"
					className="rounded-full"
					disabled={size === DEFAULT_UI_SIZE}
					onClick={() => change("reset")}
				>
					{t("common.uiSize.reset")}
				</Button>
			</span>
		</section>
	);
}
