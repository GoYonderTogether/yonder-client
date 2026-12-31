import { Avatar, Button, Checkbox, cn, EmptyState, LoadingRow, SearchInput, TextField } from "@yonder/ui-components";
import { useContactActions, useContacts } from "@yonder/ui-data";
import { PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Users, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PEOPLE_ENABLED } from "../../app/conversation-path.ts";
import { ActionError } from "./action-error.tsx";

export function CreateGroup({
	mobile,
	onCreated,
	onCancel,
	onAddContact,
}: {
	mobile?: boolean;
	onCreated: (id: string) => void;
	onCancel?: () => void;
	onAddContact?: () => void;
}) {
	const { t } = useTranslation();
	const contacts = useContacts();
	const formId = useId();
	const page = PEOPLE_ENABLED && !onCancel;
	function frame(content: ReactNode, action?: ReactNode) {
		return page ? (
			<PageFrame title={t("chatActions.createGroup")} action={action}>
				{content}
			</PageFrame>
		) : (
			content
		);
	}
	const { createGroup } = useContactActions();
	const [query, setQuery] = useState("");
	const lastAdded = useRef<string | null>(null);
	const [name, setName] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const items = (contacts.data?.items ?? []).filter((member) => !PEOPLE_ENABLED || member.kind === "person");
	if (contacts.isPending) return frame(<LoadingRow label={t("app.loading")} />);
	if (contacts.isError && !contacts.data)
		return frame(
			<EmptyState
				title={t("people.friendsLoadFailed")}
				action={<Button onClick={() => void contacts.refetch()}>{t("app.retry")}</Button>}
			/>,
		);
	if (PEOPLE_ENABLED && items.length < 2)
		return frame(
			<EmptyState
				className="my-auto"
				icon={<Users size={ICON_SIZE.lg} aria-hidden />}
				title={t(items.length ? "people.oneMoreFriend" : "people.noFriends")}
				body={t("people.groupRequiresFriends")}
				action={
					onAddContact && (
						<Button variant="primary" onClick={onAddContact}>
							{t("chatActions.addContact")}
						</Button>
					)
				}
			/>,
		);
	const byId = new Map(items.map((member) => [member.id, member]));
	const chosen = selected.flatMap((id) => byId.get(id) ?? []);
	const selectedIds = chosen.map((member) => member.id);
	const remove = (id: string) => setSelected(selectedIds.filter((value) => value !== id));
	const needle = query.trim().replace(/^@/, "").toLocaleLowerCase();
	const visible = items.filter((member) =>
		`${member.displayName} ${member.handle}`.toLocaleLowerCase().includes(needle),
	);
	const done = (
		<Button
			className="shrink-0 whitespace-nowrap"
			type="submit"
			variant={mobile ? "link" : "primary"}
			form={formId}
			loading={createGroup.isPending}
			disabled={selectedIds.length < 2}
		>
			{page && selectedIds.length ? t("people.groupDone", { count: selectedIds.length }) : t("app.done")}
		</Button>
	);
	return frame(
		<form
			id={formId}
			className={cn(
				"mx-auto flex w-full min-w-0 grow flex-col gap-[var(--spacing-3)]",
				onCancel && "p-[var(--spacing-5)]",
				page ? "@container h-0 max-w-[var(--width-wide)] overflow-y-auto" : "max-w-[var(--width-sheet)]",
			)}
			onSubmit={(event) => {
				event.preventDefault();
				if (selectedIds.length >= 2 && !createGroup.isPending)
					createGroup.mutate(
						{ memberIds: selectedIds, ...(name.trim() ? { title: name.trim() } : {}) },
						{ onSuccess: (conversation) => onCreated(conversation.id) },
					);
			}}
		>
			{!page && (
				<TextField
					inline
					label={t("chatActions.groupName")}
					placeholder={t("chatActions.groupNamePlaceholder")}
					value={name}
					onChange={(event) => setName(event.target.value)}
					maxLength={80}
				/>
			)}

			<div
				className={
					page
						? "grid min-h-[calc(var(--row-height)*2+var(--spacing-3))] flex-1 grid-cols-[fit-content(52%)_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-y-[var(--spacing-2)] @lg:grid-cols-2 @lg:gap-x-[var(--spacing-5)]"
						: "contents"
				}
			>
				{page && (
					<div
						className={cn(
							chosen.length > 0 && "pe-[var(--spacing-2)] @lg:pe-0",
							"col-start-1 row-start-1 flex min-w-0 items-center @lg:col-start-2 @lg:row-span-2 @lg:row-start-1 @lg:min-h-0 @lg:flex-col @lg:items-stretch @lg:border-s @lg:border-[var(--color-border-subtle)] @lg:ps-[var(--spacing-5)]",
						)}
					>
						<p className="hidden min-h-[var(--control-md)] items-center text-caption text-[var(--color-text-secondary)] @lg:mb-[var(--spacing-2)] @lg:flex">
							{t("people.groupChosen")}
						</p>
						<div className="flex min-w-0 overflow-x-auto [scrollbar-width:none] @lg:flex-1 @lg:flex-col @lg:overflow-x-hidden @lg:overflow-y-auto @lg:[scrollbar-width:auto]">
							{chosen.map((member) => (
								<button
									type="button"
									key={member.id}
									ref={(node) => {
										if (node && lastAdded.current === member.id) {
											lastAdded.current = null;
											node.scrollIntoView?.({ block: "nearest", inline: "nearest" });
										}
									}}
									className="flex size-[var(--hit-target)] shrink-0 cursor-pointer items-center justify-center gap-[var(--spacing-3)] rounded-[var(--radius-control)] hover:bg-[var(--color-bg-hover)] focus-visible:-outline-offset-2 active:bg-[var(--color-bg-hover)] @lg:h-auto @lg:w-full @lg:justify-start @lg:p-[var(--spacing-2)]"
									aria-label={t("members.group.removeMember", { name: member.displayName })}
									title={member.displayName}
									disabled={createGroup.isPending}
									onClick={() => remove(member.id)}
								>
									<Avatar
										name={member.displayName}
										src={member.avatarUrl}
										kind={member.kind}
										color={member.avatarColor}
										size={36}
									/>
									<span className="hidden min-w-0 flex-1 truncate text-start text-body @lg:block">
										{member.displayName}
									</span>
									<X
										aria-hidden
										size={ICON_SIZE.sm}
										className="hidden shrink-0 text-[var(--color-text-secondary)] @lg:block"
									/>
								</button>
							))}
						</div>
					</div>
				)}
				<SearchInput
					className={page ? "col-start-2 row-start-1 min-w-0 self-center @lg:col-start-1" : undefined}
					appearance={page ? "inline" : "boxed"}
					placeholder={t("chatActions.searchContacts")}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.preventDefault();
					}}
				/>
				{!page && (
					<p aria-live="polite" className="text-caption text-[var(--color-text-secondary)]">
						{PEOPLE_ENABLED && selectedIds.length < 2
							? t(selectedIds.length ? "people.groupOneMore" : "people.groupMinimum")
							: t("chatActions.selected", { count: selectedIds.length })}
					</p>
				)}
				{visible.length ? (
					<fieldset
						className={cn(
							"flex min-w-0 flex-col",
							page &&
								"col-span-full row-start-2 min-h-0 overflow-y-auto [&>label]:shrink-0 [&_input]:!rounded-full @lg:col-span-1 @lg:col-start-1",
						)}
						aria-label={t("chatActions.selectContacts")}
					>
						{visible.map((member) => (
							<Checkbox
								key={member.id}
								checked={selectedIds.includes(member.id)}
								disabled={createGroup.isPending || (selectedIds.length >= 99 && !selectedIds.includes(member.id))}
								onChange={(event) => {
									if (!event.target.checked) return remove(member.id);
									if (page) {
										lastAdded.current = member.id;
										setQuery("");
									}
									setSelected([...selectedIds, member.id]);
								}}
								className="!items-center gap-[var(--spacing-3)] rounded-[var(--radius-control)] px-[var(--spacing-2)] py-[var(--spacing-2)] hover:bg-[var(--color-bg-hover)] [&>span]:min-w-0"
							>
								<span className="flex min-w-0 items-center gap-[var(--spacing-3)]">
									<Avatar
										name={member.displayName}
										src={member.avatarUrl}
										kind={member.kind}
										color={member.avatarColor}
										size={36}
									/>
									<span className="truncate text-body text-[var(--color-text-primary)]">{member.displayName}</span>
								</span>
							</Checkbox>
						))}
					</fieldset>
				) : (
					<div className={page ? "col-span-full row-start-2 @lg:col-span-1 @lg:col-start-1" : "contents"}>
						<EmptyState
							variant="inline"
							title={t(items.length ? "chatActions.noResults" : "chatActions.contactsEmpty")}
						/>
					</div>
				)}
			</div>
			<div
				className={cn(
					"mt-auto flex shrink-0 flex-col gap-[var(--spacing-2)]",
					!page && "sticky bottom-0 bg-[var(--color-bg-page)] py-[var(--spacing-3)]",
				)}
			>
				<ActionError error={createGroup.error} />
				<div className="flex items-center justify-end gap-[var(--spacing-3)]">
					{PEOPLE_ENABLED && (
						<div className="me-auto text-caption text-[var(--color-text-secondary)]">
							{page && selectedIds.length < 2 && (
								<p className="text-[var(--color-text-primary)]">
									{t(selectedIds.length ? "people.groupOneMore" : "people.groupMinimum")}
								</p>
							)}
							<p>{t("people.groupRead")}</p>
						</div>
					)}
					{onCancel && (
						<Button onClick={onCancel} disabled={createGroup.isPending}>
							{t("app.cancel")}
						</Button>
					)}
					{!mobile && done}
				</div>
			</div>
		</form>,
		mobile ? done : undefined,
	);
}
