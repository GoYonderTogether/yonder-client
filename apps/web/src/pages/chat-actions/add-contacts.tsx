import { Avatar, BrandedQrCode, Button, EmptyState, ListGroup, ListRow, SearchInput } from "@yonder/ui-components";
import { useContactActions, useContactSearch, useContacts, useFriendRequestActions, usePerson } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Gift, ScanLine } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PEOPLE_ENABLED } from "../../app/conversation-path.ts";
import { cardLink, cardOrigin } from "../../lib/card-link.ts";
import { shouldShowScanner } from "../../lib/platform.ts";
import { ActionError } from "./action-error.tsx";

export function AddContacts({
	initialQuery = "",
	onOpen,
	onScan,
	onInvite,
}: {
	initialQuery?: string;
	onOpen: (id: string) => void;
	onScan?: () => void;
	onInvite?: () => void;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const [input, setInput] = useState(initialQuery);
	const [query, setQuery] = useState(initialQuery.replace(/^@/, ""));
	const results = useContactSearch(query);
	const { addContact } = useContactActions();
	const { request } = useFriendRequestActions();
	const contacts = useContacts();
	const matches = results.data?.items.filter((member) => !PEOPLE_ENABLED || member.kind === "person");
	const empty = !query && !input.trim();
	const scan = empty && onScan && shouldShowScanner();
	const [sent, setSent] = useState<Record<string, boolean>>({});
	const [added, setAdded] = useState<Record<string, string>>({});
	return (
		<div className="flex flex-col gap-[var(--spacing-6)] p-[var(--spacing-5)]">
			<form
				className="flex items-center gap-[var(--spacing-2)]"
				onSubmit={(event) => {
					event.preventDefault();
					setQuery(input.trim().replace(/^@/, ""));
				}}
			>
				<div className="min-w-0 flex-1">
					<SearchInput
						placeholder={t("chatActions.searchPlaceholder")}
						value={input}
						onChange={(event) => {
							setInput(event.target.value);
							if (!event.target.value.trim()) setQuery("");
						}}
						maxLength={40}
						fieldSize="lg"
						required
					/>
				</div>
				{input.trim() ? (
					<Button type="submit" variant="primary" loading={results.isFetching}>
						{t("chatActions.search")}
					</Button>
				) : null}
			</form>
			{empty && (scan || onInvite) ? (
				<ListGroup appearance="plain">
					{scan ? (
						<ListRow
							chevron
							leading={<ScanLine size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} aria-hidden />}
							title={t("chatActions.scan")}
							subtitle={t("friendQr.scanDescription")}
							onClick={onScan}
						/>
					) : null}
					{onInvite ? (
						<ListRow
							chevron
							leading={<Gift size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} aria-hidden />}
							title={t("friendQr.inviteTitle")}
							subtitle={t("friendQr.inviteDescription")}
							onClick={onInvite}
						/>
					) : null}
				</ListGroup>
			) : null}
			<ActionError error={results.error ?? addContact.error ?? request.error} />
			{query && results.isSuccess && !matches?.length ? (
				<EmptyState variant="inline" title={t("chatActions.noResults")} />
			) : null}
			{PEOPLE_ENABLED && matches?.length ? (
				<p className="text-caption text-[var(--color-text-secondary)]">{t("people.directRead")}</p>
			) : null}
			{matches?.map((member) => (
				<div
					key={member.id}
					className="flex min-w-0 items-center gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)]"
				>
					<Avatar
						name={member.displayName}
						src={member.avatarUrl}
						kind={member.kind}
						color={member.avatarColor}
						size={40}
					/>
					<div className="min-w-0 flex-1">
						<p className="truncate text-body font-medium">{member.displayName}</p>
						{added[member.id] ? (
							<p role="status" className="text-caption text-[var(--color-text-secondary)]">
								{t("chatActions.added")}
							</p>
						) : null}
					</div>
					{sent[member.id] ? (
						<span role="status">{t("friendRequests.sent")}</span>
					) : added[member.id] ? (
						<Button size="sm" onClick={() => onOpen(added[member.id] as string)}>
							{t("chatActions.message")}
						</Button>
					) : (
						<Button
							size="sm"
							loading={addContact.isPending && addContact.variables === member.id}
							disabled={addContact.isPending || request.isPending}
							onClick={() => {
								if (!contacts.data?.items.some((item) => item.id === member.id)) {
									request.mutate(member.id, { onSuccess: () => setSent((old) => ({ ...old, [member.id]: true })) });
									return;
								}
								addContact.mutate(member.id, {
									onSuccess: ({ conversation }) => {
										setAdded((current) => ({ ...current, [member.id]: conversation.id }));
									},
								});
							}}
						>
							{t("chatActions.add")}
						</Button>
					)}
				</div>
			))}
			{empty && person?.handle ? (
				<div className="flex flex-col items-center gap-[var(--spacing-2)] py-[var(--spacing-8)]">
					<BrandedQrCode value={cardLink(person.handle, cardOrigin())} label={t("friendQr.myCode")} />
					<p className="text-body font-medium">{person.displayName}</p>
					{PEOPLE_ENABLED ? (
						<p className="select-text text-caption text-[var(--color-text-secondary)]">@{person.handle}</p>
					) : null}
					<p className="text-caption text-[var(--color-text-secondary)]">{t("friendQr.myCodeDescription")}</p>
				</div>
			) : null}
		</div>
	);
}
