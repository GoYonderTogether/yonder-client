import {
	Avatar,
	BrandedQrCode,
	Button,
	cn,
	EmptyState,
	ListGroup,
	ListRow,
	LoadingRow,
	SearchInput,
} from "@yonder/ui-components";
import {
	useContactActions,
	useContactSearch,
	useContacts,
	useFriendRequestActions,
	useFriendRequests,
	usePerson,
} from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ScanLine, Share2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PEOPLE_ENABLED } from "../../app/conversation-path.ts";
import { cardLink, cardOrigin, isCardRef } from "../../lib/card-link.ts";
import { shouldShowScanner } from "../../lib/platform.ts";
import { ActionError } from "./action-error.tsx";

const isPhone = (value: string) => /^\+?[\d\s-]+$/.test(value.trim());

export function AddContacts({
	initialQuery = "",
	onOpen,
	onScan,
	onInvite,
	page = false,
}: {
	initialQuery?: string;
	onOpen: (id: string) => void;
	onScan?: () => void;
	onInvite?: () => void;
	page?: boolean;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const scanned = initialQuery.replace(/^@/, "");
	const [input, setInput] = useState(isPhone(initialQuery) ? initialQuery : "");
	const [query, setQuery] = useState(isCardRef(scanned) ? scanned : input.trim());
	const phone = isPhone(input);
	const results = useContactSearch(query);
	const scan = onScan && shouldShowScanner();
	const empty = !query && !input.trim();
	return (
		<div
			className={cn(
				"mx-auto flex w-full min-w-0 max-w-[var(--width-sheet)] flex-col gap-[var(--spacing-4)]",
				!page && "p-[var(--spacing-5)]",
			)}
		>
			<form
				className="flex items-center gap-[var(--spacing-2)]"
				onSubmit={(event) => {
					event.preventDefault();
					if (!phone) return;
					const next = input.trim();
					if (next && query === next) void results.refetch();
					else setQuery(next);
				}}
			>
				<div className="min-w-0 flex-1">
					<SearchInput
						placeholder={t("chatActions.searchPlaceholder")}
						value={input}
						onChange={(event) => {
							const next = event.target.value;
							setInput(next);
							if (next.trim() !== query) setQuery("");
						}}
						maxLength={40}
						required
					/>
				</div>
				{input.trim() ? (
					<Button type="submit" disabled={!phone} variant="primary" loading={results.isFetching}>
						{t("chatActions.search")}
					</Button>
				) : null}
			</form>
			{query && <SearchResults key={query} results={results} onOpen={onOpen} />}
			{empty && (scan || onInvite) ? (
				<ListGroup appearance="plain">
					{scan ? (
						<ListRow
							chevron
							className={page ? "!px-[var(--spacing-2)]" : undefined}
							leading={<ScanLine size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
							title={t("chatActions.scan")}
							onClick={onScan}
						/>
					) : null}
					{onInvite ? (
						<ListRow
							chevron
							className={page ? "!px-[var(--spacing-2)]" : undefined}
							leading={<Share2 size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
							title={t("friendQr.inviteTitle")}
							aria-label={t("friendQr.inviteTitle")}
							subtitle={t("people.inviteNewUser")}
							onClick={onInvite}
						/>
					) : null}
				</ListGroup>
			) : null}
			{empty && isCardRef(person?.cardRef) ? (
				<div className="flex min-w-0 flex-col items-center gap-[var(--spacing-1)] border-t border-[var(--color-border-subtle)] pt-[var(--spacing-6)] text-center">
					<p className="max-w-full truncate text-body font-medium">{person.displayName}</p>
					<BrandedQrCode value={cardLink(person.cardRef, cardOrigin())} label={t("friendQr.myCode")} size={180} />
					<p className="text-caption text-[var(--color-text-secondary)]">{t("friendQr.myCodeDescription")}</p>
				</div>
			) : null}
		</div>
	);
}

function SearchResults({
	results,
	onOpen,
}: {
	results: ReturnType<typeof useContactSearch>;
	onOpen: (id: string) => void;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const contacts = useContacts();
	const requests = useFriendRequests();
	const { addContact } = useContactActions();
	const { request, accept } = useFriendRequestActions();
	const [added, setAdded] = useState<Record<string, string>>({});
	if (results.isPending) return <LoadingRow label={t("app.loading")} />;
	if (results.isError) return <ActionError error={results.error} />;
	const matches = results.data.items.filter(
		(member) => !PEOPLE_ENABLED || (member.kind === "person" && member.id !== person?.id),
	);
	if (!matches.length) return <EmptyState title={t("chatActions.noResults")} />;
	if (contacts.isPending || requests.isPending) return <LoadingRow label={t("app.loading")} />;
	const failed = !contacts.data ? contacts : !requests.data ? requests : null;
	if (failed)
		return (
			<EmptyState
				variant="inline"
				title={t(!contacts.data ? "people.friendsLoadFailed" : "friendRequests.loadListFailed")}
				action={<Button onClick={() => void failed.refetch()}>{t("app.retry")}</Button>}
			/>
		);
	const busy = addContact.isPending || request.isPending || accept.isPending;
	return (
		<>
			{PEOPLE_ENABLED ? (
				<p className="text-caption text-[var(--color-text-secondary)]">{t("people.directRead")}</p>
			) : null}
			<ActionError error={addContact.error ?? request.error ?? accept.error} />
			{matches.map((member) => {
				const friend = contacts.data?.items.some((contact) => contact.id === member.id);
				const pending =
					!friend &&
					requests.data?.items.find(
						(item) => item.status === "pending" && (item.sender.id === member.id || item.recipient.id === member.id),
					);
				const incoming = pending && pending.sender.id === member.id;
				const conversationId = added[member.id];
				return (
					<div key={member.id} className="flex min-w-0 items-center gap-[var(--spacing-3)] py-[var(--spacing-2)]">
						<Avatar
							name={member.displayName}
							src={member.avatarUrl}
							kind={member.kind}
							color={member.avatarColor}
							size={40}
						/>
						<div className="min-w-0 flex-1">
							<p className="truncate text-body font-medium">{member.displayName}</p>
							{incoming && (
								<p className="truncate text-caption text-[var(--color-text-secondary)]">
									{t("friendRequests.incoming")}
								</p>
							)}
						</div>
						{pending && !incoming ? (
							<span role="status" className="text-caption text-[var(--color-text-secondary)]">
								{t("friendRequests.sent")}
							</span>
						) : pending ? (
							<Button
								size="sm"
								disabled={busy}
								loading={accept.isPending && accept.variables === pending.id}
								onClick={() => accept.mutate(pending.id)}
							>
								{t("friendRequests.accept")}
							</Button>
						) : conversationId ? (
							<Button size="sm" onClick={() => onOpen(conversationId)}>
								{t("chatActions.message")}
							</Button>
						) : (
							<Button
								size="sm"
								disabled={busy}
								loading={
									(addContact.isPending && addContact.variables === member.id) ||
									(request.isPending && request.variables === member.id)
								}
								onClick={() => {
									if (!friend) return request.mutate(member.id);
									addContact.mutate(member.id, {
										onSuccess: ({ conversation }) => {
											if (PEOPLE_ENABLED) onOpen(conversation.id);
											else setAdded((current) => ({ ...current, [member.id]: conversation.id }));
										},
									});
								}}
							>
								{t(PEOPLE_ENABLED && friend ? "chatActions.message" : "chatActions.add")}
							</Button>
						)}
					</div>
				);
			})}
		</>
	);
}
