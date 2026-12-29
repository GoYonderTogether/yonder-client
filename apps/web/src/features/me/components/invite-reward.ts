import type { InviteResponse } from "@yonder/protocol";
import type { TFunction } from "i18next";

export function referralLabel(
	t: TFunction,
	reward: NonNullable<InviteResponse["pointRewards"]>,
	mode: "detail" | "entry" | "action" = "detail",
) {
	const action = mode === "action";
	if (reward.earnedThisMonth >= reward.monthlyLimit) return action ? undefined : t("me.quota.inviteCap");
	if (reward.capacityReached) return action ? undefined : t("me.quota.inviteFull");
	if (reward.kind === "card") {
		if (mode === "entry") return t("me.quota.cardHeadline");
		return t(action ? "me.quota.inviteForCard" : "me.quota.membership.inviteCard");
	}
	return t(
		action
			? "me.quota.membership.invite"
			: reward.kind
				? "me.quota.membership.inviteReward"
				: "me.quota.membership.reward",
		{ points: reward.points },
	);
}
