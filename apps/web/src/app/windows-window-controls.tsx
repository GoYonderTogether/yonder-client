import type { Window as NativeWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isWindowsDesktopShell } from "../lib/platform.ts";

const BUTTON =
	"flex h-full w-[var(--window-control-width)] items-center justify-center transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]";

/**
 * Windows draws no system title bar (`decorations: false`), so the caption buttons sit in the
 * top-right corner, mirroring where macOS puts its traffic lights on the left. Pages keep that
 * corner free through `--window-controls-end`.
 */
export function WindowsWindowControls() {
	const { t } = useTranslation();
	const [caption, setCaption] = useState<NativeWindow>();
	const [maximized, setMaximized] = useState(false);

	useEffect(() => {
		if (!isWindowsDesktopShell()) return;
		let cancelled = false;
		let stop: (() => void) | undefined;
		async function attach() {
			const { getCurrentWindow } = await import("@tauri-apps/api/window");
			const current = getCurrentWindow();
			if (current.label !== "main" || cancelled) return;
			// Keep the native frame during startup and if the bridge cannot be initialized.
			const sync = async () => {
				const value = await current.isMaximized();
				if (!cancelled) setMaximized(value);
			};
			await sync();
			if (cancelled) return;
			const unlisten = await current.onResized(() => void sync().catch(() => {}));
			if (cancelled) return unlisten();
			stop = unlisten;
			await current.setDecorations(false);
			if (!cancelled) setCaption(current);
		}
		void attach().catch(() => stop?.());
		return () => {
			cancelled = true;
			stop?.();
		};
	}, []);

	if (!caption) return null;
	const run = (action: "minimize" | "toggleMaximize" | "close") =>
		void caption[action]().catch(() => {
			// Leave the app controls available if restoring the native frame also fails.
			void caption.setDecorations(true).then(
				() => setCaption(undefined),
				() => {},
			);
		});
	return (
		<div
			data-window-controls
			className="fixed end-0 top-0 z-[90] flex h-[var(--window-control-height)] select-none items-stretch text-[var(--color-text-primary)]"
		>
			<div data-tauri-drag-region className="flex-1" />
			<button
				type="button"
				aria-label={t("windowControls.minimize")}
				className={BUTTON}
				onClick={() => run("minimize")}
			>
				<Minus className="size-[var(--icon-sm)]" aria-hidden="true" />
			</button>
			<button
				type="button"
				aria-label={maximized ? t("windowControls.restore") : t("windowControls.maximize")}
				className={BUTTON}
				onClick={() => run("toggleMaximize")}
			>
				{maximized ? (
					<Copy className="size-[var(--icon-sm)]" aria-hidden="true" />
				) : (
					<Square className="size-[calc(var(--icon-sm)-2px)]" aria-hidden="true" />
				)}
			</button>
			<button
				type="button"
				aria-label={t("windowControls.close")}
				className={`${BUTTON} hover:bg-[var(--color-window-close-hover)]! hover:text-[var(--color-window-close-hover-fg)]`}
				onClick={() => run("close")}
			>
				<X className="size-[var(--icon-sm)]" aria-hidden="true" />
			</button>
		</div>
	);
}
