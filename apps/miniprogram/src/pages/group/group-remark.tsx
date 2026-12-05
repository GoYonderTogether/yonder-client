import { Input, Text, View } from "@tarojs/components";
import { GROUP_REMARK_MAX_LENGTH } from "@yonder/protocol";
import { useState } from "react";
import { Button, Row } from "../../components/ui";
import { t } from "../../lib/i18n";
import { api } from "../../lib/runtime";

export function GroupRemark({
	conversationId,
	remark,
	onSaved,
}: {
	conversationId: string;
	remark: string | null;
	onSaved: () => Promise<unknown>;
}) {
	const [draft, setDraft] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const value = draft?.trim() || null;
	const title = t("群备注", "Group remark");
	return (
		<View className="mini-card">
			{draft === null ? (
				<Row title={title} detail={remark ?? t("未设置", "Not set")} onClick={() => setDraft(remark ?? "")} />
			) : (
				<>
					<Text className="mini-subtitle">{title}</Text>
					<Input
						className="mini-input"
						value={draft}
						maxlength={GROUP_REMARK_MAX_LENGTH}
						disabled={busy}
						onInput={({ detail }) => {
							setFailed(false);
							setDraft(detail.value);
						}}
					/>
					<Text className={failed ? "mini-error" : "mini-muted"}>
						{failed
							? t("群备注保存失败，请重试。", "Could not save the group remark. Please try again.")
							: t("仅自己可见。留空恢复群原名。", "Only you see this name. Leave it blank to use the group name.")}
					</Text>
					<Button
						loading={busy}
						disabled={busy || value === remark}
						onClick={async () => {
							setBusy(true);
							setFailed(false);
							try {
								await api.setGroupRemark(conversationId, value);
								await onSaved();
								setDraft(null);
							} catch {
								setFailed(true);
							} finally {
								setBusy(false);
							}
						}}
					>
						{t("保存", "Save")}
					</Button>
					<Button
						secondary
						disabled={busy}
						onClick={() => {
							setDraft(null);
							setFailed(false);
						}}
					>
						{t("取消", "Cancel")}
					</Button>
				</>
			)}
		</View>
	);
}
