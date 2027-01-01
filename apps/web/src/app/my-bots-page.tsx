import { IconButton } from "@yonder/ui-components";
import { useBot } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { SettingsFrame } from "../features/me/views/settings-frame.tsx";
import { BotList } from "../features/members/index.ts";
import { UnreadBadge } from "../pages/unread-badge.tsx";
import { useBotChoices } from "./use-bot-choices.tsx";
import type { PageNavigationState } from "./use-page-navigation.ts";

export function MyBotsPage({ onOpen }: { onOpen: (botId: string) => void }) {
	const main = useBot();
	const { choices, create } = useBotChoices();
	const currentPath = (useLocation().state as PageNavigationState | null)?.tabLocation?.split(/[?#]/)[0];
	const current = choices.find((choice) => choice.path === currentPath);
	const byId = new Map(choices.map((choice) => [choice.id, choice]));

	const { t } = useTranslation();
	const label = t("chatActions.createBot");

	return (
		<SettingsFrame
			section="bots"
			title={<h1 className="truncate">{t("bots.myBots")}</h1>}
			action={
				<IconButton size="sm" aria-label={label} title={label} onClick={create}>
					<Plus size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
			}
		>
			<BotList
				onOpen={onOpen}
				main={main ?? undefined}
				current={current?.id}
				trailing={(bot) => {
					const choice = byId.get(bot.id);
					if (choices.length < 2 || !choice?.unread || choice === current) return null;
					return <UnreadBadge count={choice.unread} dot={choice.muted} />;
				}}
			/>
		</SettingsFrame>
	);
}
