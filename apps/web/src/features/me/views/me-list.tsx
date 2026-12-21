import { Avatar, cn } from "@yonder/ui-components";
import { useMe } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { ME_GROUPS, sectionLabelKey } from "./sections.tsx";

const ROW =
	"flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] px-[var(--spacing-3)] py-[var(--spacing-1)] text-start text-body text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]";

export interface MeListProps {
	/** The section open on the right on desktop; highlighted in the list. */
	current: string | null;
	onOpen: (section: string) => void;
}

export function MeList({ current, onOpen }: MeListProps) {
	const { t } = useTranslation();
	const person = useMe().data?.member;
	const mobile = useShellChrome().mode === "mobile";
	const name = person?.displayName ?? t("app.loading");
	const handle = person && `@${person.handle}`;
	function row(id: string, label: string) {
		return (
			<button
				type="button"
				aria-current={current === id ? "page" : undefined}
				aria-label={id === "profile" ? label : undefined}
				className={cn(
					ROW,
					mobile ? "min-h-[var(--hit-target)]" : "min-h-[var(--control-sm)]",
					current === id ? "bg-[var(--color-bg-selected)]" : "hover:bg-[var(--color-bg-hover)]",
				)}
				onClick={() => onOpen(id)}
			>
				{id === "profile" ? (
					<>
						<Avatar name={name} src={person?.avatarUrl} color={person?.avatarColor} size={32} />
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="truncate font-medium">{name}</span>
							{handle && <span className="truncate text-caption text-[var(--color-text-secondary)]">{handle}</span>}
						</span>
						<span className="shrink-0 text-caption text-[var(--color-text-secondary)]">{label}</span>
					</>
				) : (
					label
				)}
			</button>
		);
	}

	return (
		<ListFrame title={t("nav.settings")}>
			<nav aria-label={t("me.title")} className="flex flex-col gap-[var(--spacing-3)]">
				{ME_GROUPS.map((group) => (
					<section key={group.id}>
						<h2 className="px-[var(--spacing-3)] pb-[var(--spacing-1)] text-caption font-medium text-[var(--color-text-tertiary)]">
							{t(`me.groups.${group.id}`)}
						</h2>
						<ul>
							{group.sections.map((section) => (
								<li key={section.id}>{row(section.id, t(sectionLabelKey(section)))}</li>
							))}
						</ul>
					</section>
				))}
				{row("about", t("me.sections.about"))}
			</nav>
		</ListFrame>
	);
}
