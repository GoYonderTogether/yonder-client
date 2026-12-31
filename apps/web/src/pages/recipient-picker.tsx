import type { Conversation } from "@yonder/protocol";
import { Button, Checkbox, EmptyState, ListGroup, SearchInput } from "@yonder/ui-components";
import type { useConversations } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useInRouterContext } from "react-router";
import { ConversationAvatar, conversationTitle } from "./conversation-presentation.tsx";

export function RecipientPicker({
	personId,
	peopleOnly,
	conversations,
	eligible,
	busy,
	locked,
	selected,
	setSelected,
	dismiss,
}: {
	personId: string | undefined;
	peopleOnly: boolean;
	conversations: ReturnType<typeof useConversations>;
	eligible: Conversation[];
	busy: boolean;
	locked: boolean;
	selected: string[];
	setSelected: (ids: string[]) => void;
	dismiss: () => void;
}) {
	const { t } = useTranslation();
	const routed = useInRouterContext();
	const search = t(peopleOnly ? "chat.forwardPeopleSearch" : "chat.forwardSearch");
	const [query, setQuery] = useState("");
	const needle = query.trim().toLowerCase();
	const visible = locked
		? eligible
		: eligible.filter(
				(item) =>
					conversationTitle(item, personId).toLowerCase().includes(needle) ||
					(item.kind === "direct" &&
						item.members.some(
							(m) =>
								m.memberId !== personId &&
								(m.displayName.toLowerCase().includes(needle) || m.handle?.toLowerCase().includes(needle)),
						)),
			);
	const recent = visible.filter((item) => !item.hiddenFromMessages);
	const contacts = visible.filter((item) => item.hiddenFromMessages);
	return (
		<>
			{!locked ? (
				<SearchInput
					value={query}
					aria-label={search}
					placeholder={search}
					onChange={(event) => setQuery(event.target.value)}
				/>
			) : null}
			{conversations.isLoading ? <p role="status">{t("app.loading")}</p> : null}
			{conversations.isError && !conversations.data ? (
				<Button variant="link" onClick={() => void conversations.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
			{conversations.isSuccess && !visible.length ? (
				<>
					<EmptyState variant="inline" title={t(eligible.length ? "people.noMatch" : "chat.forwardEmpty")} />
					{routed && !selected.length && !locked && !busy && (
						<div className="text-center">
							<Link to="/me/invite" onClick={dismiss} className="text-body text-[var(--color-accent)]">
								{t("inviteExperience.title")}
							</Link>
							<p className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
								{t("chat.forwardInviteOnly")}
							</p>
						</div>
					)}
				</>
			) : null}
			{[recent, contacts].map((rows, i) =>
				rows.length ? (
					<div key={i === 0 ? "recent" : "contacts"}>
						{!locked && !needle && contacts.length > 0 && (
							<p className="mb-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
								{t(i === 0 ? "chat.forwardRecent" : "chat.forwardContacts")}
							</p>
						)}
						<ListGroup>
							{rows.map((item) => (
								<li
									key={item.id}
									className="border-b border-dashed border-[var(--color-border)] last:border-b-0 hover:bg-[var(--color-bg-hover)]"
								>
									<Checkbox
										checked={locked || selected.includes(item.id)}
										disabled={busy || locked}
										onChange={(event) =>
											setSelected(
												event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id),
											)
										}
										className="flex w-full items-center gap-[var(--spacing-3)] px-[var(--spacing-3)] py-[var(--spacing-2)] [&>span:first-child]:self-center [&>span:last-child]:min-w-0"
									>
										<span className="flex min-w-0 items-center gap-[var(--spacing-3)]">
											<ConversationAvatar conversation={item} personId={personId} />
											<span className="truncate text-body text-[var(--color-text-primary)]">
												{conversationTitle(item, personId)}
											</span>
										</span>
									</Checkbox>
								</li>
							))}
						</ListGroup>
					</div>
				) : null,
			)}
		</>
	);
}
