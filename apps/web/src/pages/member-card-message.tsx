import { InteractionCard } from "@yonder/chat-presentation";
import { Avatar, InlineError, LoadingRow } from "@yonder/ui-components";
import { ApiError, useMemberProfile } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

/**
 * A member's namecard sent into a chat. The message stores only the handle, so the card is read
 * again for whoever looks at it: a closed switch, an edited card or a closed account shows here
 * the way it would on the card's own page. The face is the small card: who they are, one line of
 * facts, and nothing to decide. Tapping it opens the full card.
 */
export function MemberCardMessage({ handle }: { handle: string }) {
	const { t } = useTranslation();
	const profile = useMemberProfile(handle);
	const openMember = useOptionalSidePanel()?.openMember;
	const navigate = useNavigate();
	if (profile.isPending) return <LoadingRow label={t("app.loading")} />;
	if (profile.isError || !profile.data) {
		const missing = profile.error instanceof ApiError && (profile.error.status === 403 || profile.error.status === 404);
		return missing ? (
			<span role="status" className="interaction-card-status">
				{t("notFound.title")}
			</span>
		) : (
			<InlineError onRetry={() => void profile.refetch()} retryLabel={t("app.retry")}>
				{t("app.loadFailed")}
			</InlineError>
		);
	}
	const { card } = profile.data;
	const facts = [card.namecard?.city, ...(card.namecard?.projects ?? []).slice(0, 3)].filter(
		(value): value is string => typeof value === "string" && value !== "",
	);
	const open = () => {
		if (openMember) openMember(card.handle, card.displayName);
		else navigate(`/@${encodeURIComponent(card.handle)}`);
	};
	return (
		<InteractionCard
			className="interaction-card-preview"
			as="div"
			label={t("members.openOwner", { name: card.displayName })}
			onOpen={open}
			title={card.displayName}
			glyph={
				<Avatar
					memberId={profile.data.memberId}
					name={card.displayName}
					src={card.avatarUrl}
					color={card.avatarColor}
					kind={card.kind}
					size={32}
				/>
			}
			marker={<ChevronRight aria-hidden size={ICON_SIZE.sm} />}
			detail={
				card.bio || facts.length ? (
					<>
						{card.bio ? <span className="block truncate">{card.bio}</span> : null}
						{facts.length ? <span className="block truncate">{facts.join(" · ")}</span> : null}
					</>
				) : null
			}
		/>
	);
}
