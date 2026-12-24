import { AuthFrame } from "@yonder/auth-presentation";
import { AmbientField, Button, Logo } from "@yonder/ui-components";
import { useLocalePreference } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isDesktopExperience, isMacDesktopShell } from "../../../lib/platform.ts";

const mobilePanelVeil = { light: 0.93, dark: 0.72 };
const mobileConnectorVeil = { light: 0.96, dark: 0.87 };

export function AuthLayout({
	children,
	footer,
	panel = true,
	back,
}: {
	children: ReactNode;
	footer?: ReactNode;
	panel?: boolean;
	back?: ReactNode;
}) {
	const { locale, setLocale } = useLocalePreference();
	const { t } = useTranslation();
	const language = (
		<Button
			variant="ghost"
			size="sm"
			lang={locale === "zh-CN" ? "en" : "zh-CN"}
			onClick={() => setLocale(locale === "zh-CN" ? "en" : "zh-CN")}
		>
			{locale === "zh-CN" ? t("common.locale.en") : t("common.locale.zhCN")}
		</Button>
	);
	if (!panel) {
		return (
			<main className="relative isolate flex h-dvh flex-col pt-[max(var(--spacing-2),var(--safe-area-top,env(safe-area-inset-top)),var(--window-controls-top,0px))] pb-[max(var(--spacing-3),var(--safe-area-bottom,env(safe-area-inset-bottom)))]">
				<AmbientField veil={isDesktopExperience() ? undefined : mobileConnectorVeil} />
				<div
					data-tauri-drag-region
					className="relative flex shrink-0 items-center justify-end ps-[var(--spacing-4)] pe-[calc(var(--spacing-4)+var(--window-controls-end,0px))]"
				>
					<div className="absolute start-[calc((100%-var(--window-controls-end,0px))/2)] -translate-x-1/2">
						<Logo size={28} />
					</div>
					{back ? (
						<div className={isMacDesktopShell() ? "mr-auto pl-[var(--spacing-16)]" : "mr-auto"}>{back}</div>
					) : null}
					{language}
				</div>
				<div className="my-auto flex min-h-0 flex-col">
					<div className="min-h-0 overflow-y-auto px-[var(--spacing-5)] py-[var(--spacing-3)]">
						<div className="mx-auto w-full max-w-[820px]">{children}</div>
					</div>
					<div className="shrink-0 px-[var(--spacing-4)] pt-[var(--spacing-2)]">{footer}</div>
				</div>
			</main>
		);
	}
	return (
		<main>
			<AmbientField veil={isDesktopExperience() ? undefined : mobilePanelVeil} />
			<div data-tauri-drag-region className="absolute inset-x-0 top-0 h-[var(--window-control-height,0px)]" />
			<AuthFrame
				as="div"
				locale={language}
				brand={
					<>
						<Logo size={28} fit="text" />
						<span>Yonder</span>
					</>
				}
				footer={footer}
			>
				{children}
			</AuthFrame>
		</main>
	);
}
