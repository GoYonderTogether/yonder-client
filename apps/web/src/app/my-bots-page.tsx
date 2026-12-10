import { IconButton } from "@yonder/ui-components";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BotForm, BotList } from "../features/members/index.ts";

export function MyBotsPage({ onOpen }: { onOpen: (botId: string) => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [creating, setCreating] = useState(false);
	const label = t("chatActions.createBot");
	const close = () => setCreating(false);

	return (
		<PageFrame
			title={<h1 className="truncate">{t("bots.myBots")}</h1>}
			action={
				<IconButton size="sm" aria-label={label} title={label} onClick={() => setCreating(true)}>
					<Plus size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
			}
		>
			<BotList onOpen={onOpen} />
			<Overlay open={creating} title={label} closeLabel={t("app.close")} mode={mode} onClose={close}>
				<BotForm mode="create" onCreated={close} />
			</Overlay>
		</PageFrame>
	);
}
