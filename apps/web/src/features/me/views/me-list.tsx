import { Avatar, cn, IconTile, ListGroup, ListRow } from "@yonder/ui-components";
import { useMe } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { ME_GROUPS, sectionLabelKey } from "./sections.tsx";

const SIDEBAR_ROW =
	"flex min-h-[var(--control-sm)] w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] px-[var(--spacing-3)] py-[var(--spacing-1)] text-start text-body text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]";

export interface MeListProps {
	/** The section open on the right on desktop; highlighted in the list. */
	current: string | null;
	onOpen: (section: string) => void;
}

/**
 * The 「我」 list: profile first, then grouped settings — WeChat's 「我」 on mobile,
 * compact macOS-style navigation with unheaded accessible groups on desktop.
 */
export function MeList({ current, onOpen }: MeListProps) {
	const { t } = useTranslation();
	const person = useMe().data?.member;
	const { mode, desktop } = useShellChrome();
	const mobile = mode === "mobile";
	const name = person?.displayName ?? t("app.loading");
	const handle = person && `@${person.handle}`;
	const rowClass = (id: string) =>
		cn(SIDEBAR_ROW, current === id ? "bg-[var(--color-bg-selected)]" : "hover:bg-[var(--color-bg-hover)]");
	const avatar = (
		<Avatar
			name={person?.displayName ?? "?"}
			src={person?.avatarUrl}
			color={mobile ? person?.avatarColor : undefined}
			size={mobile ? 40 : 32}
		/>
	);
	const content = (
		<>
			{mobile ? (
				<ListGroup>
					<ListRow
						aria-label={t("me.editProfile")}
						leading={avatar}
						title={name}
						subtitle={handle}
						selected={current === "profile"}
						chevron
						onClick={() => onOpen("profile")}
					/>
				</ListGroup>
			) : (
				<button
					type="button"
					aria-label={t("me.editProfile")}
					aria-current={current === "profile" ? "page" : undefined}
					className={rowClass("profile")}
					onClick={() => onOpen("profile")}
				>
					{avatar}
					<span className="flex min-w-0 flex-col">
						<span className="truncate font-medium">{name}</span>
						{handle && <span className="truncate text-caption text-[var(--color-text-secondary)]">{handle}</span>}
					</span>
				</button>
			)}
			{ME_GROUPS.map((group) => {
				const title = t(`me.groups.${group.id}`);
				const items = group.sections.map((section) => {
					const Icon = section.icon;
					const label = t(sectionLabelKey(section));
					return mobile ? (
						<ListRow
							key={section.id}
							leading={
								<IconTile>
									<Icon />
								</IconTile>
							}
							title={label}
							chevron
							selected={current === section.id}
							onClick={() => onOpen(section.id)}
						/>
					) : (
						<li key={section.id}>
							<button
								type="button"
								aria-current={current === section.id ? "page" : undefined}
								className={rowClass(section.id)}
								onClick={() => onOpen(section.id)}
							>
								<Icon
									aria-hidden="true"
									className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-secondary)]"
								/>
								<span className="truncate">{label}</span>
							</button>
						</li>
					);
				});
				return mobile ? (
					<ListGroup key={group.id} title={title}>
						{items}
					</ListGroup>
				) : (
					<section key={group.id} aria-label={title}>
						<ul className="flex flex-col gap-[var(--spacing-1)]">{items}</ul>
					</section>
				);
			})}
		</>
	);

	return (
		<ListFrame title={t("me.title")} standaloneAction={mobile && !desktop}>
			{mobile ? (
				<div className="flex flex-col gap-[var(--spacing-5)]">{content}</div>
			) : (
				<nav aria-label={t("me.title")} className="flex flex-col gap-[var(--spacing-5)]">
					{content}
				</nav>
			)}
		</ListFrame>
	);
}
