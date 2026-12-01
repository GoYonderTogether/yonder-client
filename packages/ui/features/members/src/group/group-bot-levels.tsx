import { ownLevelBots } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { ListGroup, ListSwitch } from "@yonder/ui-components";
import { useGroupActions } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { memberFailureText } from "../profile/failure.ts";
import { ConfirmDialog } from "./confirm-dialog.tsx";

/**
 * The one switch a Bot's owner has in a group (设计 20261201-group-chat-redesign 第 3、6 节): whether
 * their own Bot takes part actively. Turning it on lets the group's requests reach the owner's private
 * memory and granted devices, so it asks first; turning it off saves at once. Only the viewer's own
 * Bots are listed, and nothing renders when they have none here.
 */
export function GroupBotLevels({ conversation }: { conversation: Conversation }) {
	const { t } = useTranslation();
	const { setBotLevel } = useGroupActions(conversation.id);
	const [raising, setRaising] = useState<{ id: string; name: string } | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const bots = ownLevelBots(conversation);
	if (!bots.length) return null;

	const save = (botMemberId: string, level: "high" | "normal", after?: () => void) => {
		setFailed(null);
		setBotLevel.mutate(
			{ botMemberId, level },
			{
				onSuccess: () => after?.(),
				onError: () => setFailed(botMemberId),
			},
		);
	};

	return (
		<>
			<ListGroup title={t("members.group.myBots")}>
				{bots.map((bot) => (
					<ListSwitch
						key={bot.memberId}
						title={t("members.group.botHighSwitch", { name: bot.displayName })}
						checked={bot.groupLevel === "high"}
						busy={setBotLevel.isPending && setBotLevel.variables?.botMemberId === bot.memberId}
						error={failed === bot.memberId && !raising ? memberFailureText(setBotLevel.error, t) : undefined}
						onChange={(on) => {
							if (on) {
								setFailed(null);
								setRaising({ id: bot.memberId, name: bot.displayName });
							} else save(bot.memberId, "normal");
						}}
					/>
				))}
			</ListGroup>
			<ConfirmDialog
				open={raising !== null}
				title={t("members.group.botHighTitle", { name: raising?.name ?? "" })}
				body={t("members.group.botHighBody")}
				confirmLabel={t("members.group.botHighConfirm")}
				tone="primary"
				busy={setBotLevel.isPending}
				error={raising && failed === raising.id ? memberFailureText(setBotLevel.error, t) : null}
				onCancel={() => setRaising(null)}
				onConfirm={() => {
					if (raising) save(raising.id, "high", () => setRaising(null));
				}}
			/>
		</>
	);
}
