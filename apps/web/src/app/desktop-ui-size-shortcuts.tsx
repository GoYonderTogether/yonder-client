import { IconButton } from "@yonder/ui-components";
import { useData } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../lib/keychain.ts";
import { isDesktopExperience, isMacDesktopShell } from "../lib/platform.ts";

const NOTICE_MS = 3000;
const DEFAULT_PERCENT = 100;
const MIN_PERCENT = 50;
const MAX_PERCENT = 150;
const STEP = 5;
const STORAGE_KEY = "web-ui-size-percent";
const RATIO_TOKEN = "--web-ui-size-ratio";

function storedPercent(raw: string | null): number {
	const value = Number(raw);
	return value >= MIN_PERCENT && value <= MAX_PERCENT && value % STEP === 0 ? value : DEFAULT_PERCENT;
}

export function DesktopUiSizeShortcuts() {
	const { storage } = useData();
	// The macOS webview and desktop browser use the same scale and keyboard handler.
	const enabled = isDesktopExperience() && (!isTauri() || isMacDesktopShell());
	const [size, setSize] = useState(() => (enabled ? storedPercent(storage.get(STORAGE_KEY)) : DEFAULT_PERCENT));
	const current = useRef(size);
	const { t } = useTranslation();
	const [shown, setShown] = useState(false);
	const hide = useRef<number | undefined>(undefined);
	const change = useCallback(
		(delta: -1 | 1 | "reset") => {
			const next =
				delta === "reset"
					? DEFAULT_PERCENT
					: Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, current.current + STEP * delta));
			if (next !== current.current) {
				current.current = next;
				setSize(next);
				storage.set(STORAGE_KEY, String(next));
			}
			window.clearTimeout(hide.current);
			setShown(true);
			hide.current = window.setTimeout(() => setShown(false), NOTICE_MS);
		},
		[storage],
	);
	useLayoutEffect(() => {
		if (!enabled) return;
		document.documentElement.style.setProperty(RATIO_TOKEN, String(size / DEFAULT_PERCENT));
	}, [enabled, size]);
	// Keep the ratio in place between key repeats. Only clear the root style when leaving desktop.
	useLayoutEffect(() => {
		if (!enabled) return;
		return () => {
			document.documentElement.style.removeProperty(RATIO_TOKEN);
		};
	}, [enabled]);
	useEffect(() => {
		if (!enabled) return;
		const onKey = (event: KeyboardEvent) => {
			if (!event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.defaultPrevented) return;
			const delta =
				event.key === "+" || event.key === "="
					? 1
					: event.key === "-"
						? -1
						: event.key === "0" && !event.shiftKey
							? "reset"
							: undefined;
			if (delta === undefined) return;
			// Consume the shortcut at the limits too, instead of falling through to host zoom.
			event.preventDefault();
			change(delta);
		};
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.clearTimeout(hide.current);
		};
	}, [change, enabled]);
	if (!enabled || !shown) return null;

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
				{size}%
			</output>
			<IconButton
				size="sm"
				className="rounded-full"
				aria-label={t("common.uiSize.smaller")}
				title={t("common.uiSize.smaller")}
				disabled={size === MIN_PERCENT}
				onClick={() => change(-1)}
			>
				<Minus size={ICON_SIZE.sm} aria-hidden="true" />
			</IconButton>
			<IconButton
				size="sm"
				className="rounded-full"
				aria-label={t("common.uiSize.larger")}
				title={t("common.uiSize.larger")}
				disabled={size === MAX_PERCENT}
				onClick={() => change(1)}
			>
				<Plus size={ICON_SIZE.sm} aria-hidden="true" />
			</IconButton>
			<span className="border-s border-[var(--color-border-subtle)] ps-[var(--spacing-1)]">
				<IconButton
					size="sm"
					className="rounded-full"
					aria-label={t("common.uiSize.reset")}
					title={t("common.uiSize.reset")}
					disabled={size === DEFAULT_PERCENT}
					onClick={() => change("reset")}
				>
					<RotateCcw size={ICON_SIZE.sm} aria-hidden="true" />
				</IconButton>
			</span>
		</section>
	);
}
