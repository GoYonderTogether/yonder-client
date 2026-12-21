import { Avatar, cn } from "@yonder/ui-components";
import { useMe } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { ChevronRight, Info } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ME_GROUPS, sectionLabelKey } from "./sections.tsx";

const ROW =
	"flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] py-[var(--spacing-1)] text-start text-body text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]";

const ICON_CLASS = "size-[var(--icon-sm)] shrink-0 text-[var(--color-text-secondary)]";

export interface MeListProps {
	/** The section open on the right on desktop; highlighted in the list. */
	current: string | null;
	onOpen: (section: string) => void;
}

/**
 * The 「我」 list: a shared six-row compact collapsible navigation across mobile and desktop.
 */
export function MeList({ current, onOpen }: MeListProps) {
	const { t } = useTranslation();
	const person = useMe().data?.member;
	const mobile = useShellChrome().mode === "mobile";
	const name = person?.displayName ?? t("app.loading");
	const handle = person && `@${person.handle}`;
	const activeGroup = ME_GROUPS.find((group) => group.sections.some((section) => section.id === current))?.id ?? null;
	const [openGroup, setOpenGroup] = useState<string | null>(activeGroup);
	const [prevCurrent, setPrevCurrent] = useState(current);
	if (current !== prevCurrent) {
		setPrevCurrent(current);
		if (current) setOpenGroup(activeGroup);
	}
	const rowClass = (selected: boolean, indent = false) =>
		cn(
			ROW,
			mobile ? "min-h-[var(--hit-target)]" : "min-h-[var(--control-sm)]",
			indent ? "pe-[var(--spacing-3)] ps-[calc(var(--spacing-10)+var(--spacing-3))]" : "px-[var(--spacing-3)]",
			selected ? "bg-[var(--color-bg-selected)]" : "hover:bg-[var(--color-bg-hover)]",
		);
	const avatar = (
		<Avatar
			name={person?.displayName ?? "?"}
			src={person?.avatarUrl}
			color={mobile ? person?.avatarColor : undefined}
			size={mobile ? 40 : 32}
		/>
	);

	return (
		<ListFrame title={t("nav.settings")}>
			<nav aria-label={t("me.title")} className="flex flex-col gap-[var(--spacing-1)]">
				{ME_GROUPS.map((group) => {
					const title = t(`me.groups.${group.id}`);
					const expanded = openGroup === group.id;
					const panelId = `me-group-${group.id}`;
					const Icon = "icon" in group ? group.icon : null;
					return (
						<div key={group.id}>
							<button
								type="button"
								aria-expanded={expanded}
								aria-controls={expanded ? panelId : undefined}
								aria-label={Icon ? undefined : title}
								className={rowClass(!expanded && activeGroup === group.id)}
								onClick={() => setOpenGroup((prev) => (prev === group.id ? null : group.id))}
							>
								{Icon ? <Icon aria-hidden="true" className={ICON_CLASS} /> : avatar}
								{Icon ? (
									<span className="min-w-0 flex-1 break-words">{title}</span>
								) : (
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="truncate font-medium">{title}</span>
										<span className="flex min-w-0 items-baseline gap-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
											<span className="truncate">{name}</span>
											{handle && <span className="truncate">{handle}</span>}
										</span>
									</span>
								)}
								<ChevronRight
									aria-hidden="true"
									className={cn(ICON_CLASS, "motion-safe:transition-transform", expanded && "rotate-90")}
								/>
							</button>
							{expanded && (
								<ul
									aria-label={title}
									id={panelId}
									className="mt-[var(--spacing-1)] flex flex-col gap-[var(--spacing-1)] motion-safe:animate-fade-in"
								>
									{group.sections.map((section) => (
										<li key={section.id}>
											<button
												type="button"
												aria-current={current === section.id ? "page" : undefined}
												className={rowClass(current === section.id, true)}
												onClick={() => onOpen(section.id)}
											>
												<span className="truncate">{t(sectionLabelKey(section))}</span>
											</button>
										</li>
									))}
								</ul>
							)}
						</div>
					);
				})}
				<button
					type="button"
					aria-current={current === "about" ? "page" : undefined}
					className={rowClass(current === "about")}
					onClick={() => onOpen("about")}
				>
					<Info aria-hidden="true" className={ICON_CLASS} />
					<span className="min-w-0 flex-1 truncate">{t("me.sections.about")}</span>
				</button>
			</nav>
		</ListFrame>
	);
}
