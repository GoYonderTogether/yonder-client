import { Text, View } from "@tarojs/components";
import { choiceCardView, isAgentCardId } from "@yonder/chat-model";
import { t } from "../lib/i18n";
import { useSession } from "../lib/runtime";
import { MessageOptions } from "../pages/chat/option-card";
import { Button } from "./ui";
import { useAgentCard } from "./use-agent-card";

type Props = { id: string; disconnected: boolean };

export function AgentCardMessage(props: Props) {
	const { status, me } = useSession();
	if (status !== "signed-in" || !me || !isAgentCardId(props.id)) return null;
	return <OwnerCard key={`${me.member.id}:${props.id}`} {...props} />;
}

function OwnerCard({ id, disconnected }: Props) {
	const { card, error, failed, stale, pending, reload, act } = useAgentCard(id);
	const view = card && choiceCardView(card, !disconnected && !pending && !error && !stale);
	if (!view && !error) return null;
	const status = view?.status
		? {
				expired: t("已过期", "Expired"),
				failed: t("失败", "Failed"),
				working: t("处理中…", "Working…"),
				done: t("已完成", "Completed"),
				dismissed: t("已关闭", "Closed"),
			}[view.status]
		: undefined;
	return (
		<View>
			{view ? (
				<MessageOptions
					question={view.question}
					summary={view.summary}
					preview={view.preview}
					result={view.result ?? status}
					options={view.options}
					images={[]}
					selected={view.selected}
					pendingId={pending}
					onChoose={view.open ? act : undefined}
				/>
			) : null}
			{failed && !stale && !error && !pending && !disconnected ? (
				<Text className="mini-muted">{t("没有成功，请再点一次。", "That did not go through. Tap again.")}</Text>
			) : null}
			{(error || stale) && !pending && !disconnected ? (
				<View>
					<Text className="mini-muted">
						{error || t("这张卡片已更改，请刷新。", "This card has changed. Refresh it.")}
					</Text>
					<Button secondary onClick={reload}>
						{t("重试", "Retry")}
					</Button>
				</View>
			) : null}
		</View>
	);
}
