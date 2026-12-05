import { GROUP_REMARK_MAX_LENGTH } from "@yonder/protocol";
import { Button, FormFooter, FormSection, ListGroup, ListRow, TextField } from "@yonder/ui-components";
import { useGroupActions } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export function GroupRemarkRow({ conversationId, remark }: { conversationId: string; remark: string | null }) {
	const { t } = useTranslation();
	const side = useSidePanel();
	const pageKey = `group-remark:${conversationId}`;
	return (
		<ListGroup>
			<ListRow
				title={t("members.group.remark")}
				trailing={remark ?? t("members.group.remarkUnset")}
				chevron
				onClick={() =>
					side.push({
						key: pageKey,
						desktopHeader: "close-only",
						title: t("members.group.remark"),
						content: <GroupRemarkPage conversationId={conversationId} remark={remark} pageKey={pageKey} />,
					})
				}
			/>
		</ListGroup>
	);
}

function GroupRemarkPage({
	conversationId,
	remark,
	pageKey,
}: {
	conversationId: string;
	remark: string | null;
	pageKey: string;
}) {
	const { t } = useTranslation();
	const { setRemark } = useGroupActions(conversationId);
	const { setDirty, back } = useSidePanel();
	const [draft, setDraft] = useState(remark ?? "");
	const [failed, setFailed] = useState(false);
	const submitting = useRef(false);
	const value = draft.trim() || null;
	const changed = value !== remark;
	useEffect(() => setDirty?.(changed), [changed, setDirty]);

	return (
		<form
			className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-4)]"
			onSubmit={async (event) => {
				event.preventDefault();
				if (!changed || submitting.current) return;
				submitting.current = true;
				setFailed(false);
				try {
					await setRemark.mutateAsync(value);
					setDirty?.(false);
					back(pageKey);
				} catch {
					setFailed(true);
				} finally {
					submitting.current = false;
				}
			}}
		>
			<FormSection>
				<TextField
					label={t("members.group.remark")}
					value={draft}
					maxLength={GROUP_REMARK_MAX_LENGTH}
					readOnly={setRemark.isPending}
					hint={t("members.group.remarkHint")}
					error={failed ? t("members.group.remarkFailed") : undefined}
					onChange={(event) => {
						setFailed(false);
						setDraft(event.target.value);
					}}
				/>
			</FormSection>
			<FormFooter>
				<Button type="submit" variant="primary" disabled={!changed} loading={setRemark.isPending}>
					{t("members.group.save")}
				</Button>
			</FormFooter>
		</form>
	);
}
