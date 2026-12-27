import { PageFrame, useShellChrome } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { MeSectionId } from "./sections.tsx";
import "./settings-detail.css";

/** The shell keeps the navigation controls. Narrow layouts also keep the title in the bar. */
export function SettingsFrame({
	section,
	title,
	action,
	children,
}: {
	section?: MeSectionId | null | undefined;
	title: ReactNode;
	action?: ReactNode;
	children: ReactNode;
}) {
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const wide = mode === "wide" && !!title;
	const heading = typeof title === "string" ? <h1 className="truncate">{title}</h1> : title;
	return (
		<PageFrame title={wide ? null : heading} action={action} width={section === "connectors" ? "full" : "reading"}>
			<div
				data-settings-detail={section ?? "subpage"}
				data-settings-wide={wide || undefined}
				data-surface={wide ? undefined : "chrome"}
				className="flex min-w-0 flex-1 flex-col motion-safe:animate-fade-in"
			>
				{wide && section === "invite" && <div className="sr-only">{heading}</div>}
				{wide && section !== "invite" && (
					<div className={section ? "mb-[var(--spacing-10)]" : "mb-[var(--spacing-6)]"}>
						<div className="text-h1 font-normal">{heading}</div>
						{section && (
							<p className="mt-[var(--spacing-1)] text-body text-[var(--color-text-tertiary)]">
								{t(`settingsDetail.${section}`)}
							</p>
						)}
					</div>
				)}
				{children}
			</div>
		</PageFrame>
	);
}
