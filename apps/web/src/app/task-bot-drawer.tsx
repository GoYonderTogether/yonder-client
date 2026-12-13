import { Overlay, ShellProvider } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { useTaskPreset } from "./use-task-preset.ts";

export function BotPresetOverlay({
	preset,
	title,
	history,
	status,
	children,
}: {
	preset: Pick<ReturnType<typeof useTaskPreset>, "drawerOpen" | "closeDrawer" | "expandDrawer">;
	title: string;
	history: ReactNode;
	status?: ReactNode;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	return (
		<Overlay
			open={preset.drawerOpen}
			onClose={preset.closeDrawer}
			title={title || t("nav.messages")}
			closeLabel={t("app.close")}
			mode="mobile"
			mobilePresentation="tall-sheet"
			onExpand={preset.expandDrawer}
			expandLabel={t("tasks.expandBotConversation", { name: title })}
		>
			<div className="flex shrink-0 justify-center empty:hidden">{status}</div>
			<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>{history}</ShellProvider>
			<div data-preset-composer className="shrink-0 px-[var(--spacing-3)] pb-[var(--spacing-2)] pt-[var(--spacing-1)]">
				{children}
			</div>
		</Overlay>
	);
}
