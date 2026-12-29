import { View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { ApiError } from "@yonder/api-client";
import { useState } from "react";
import { action, Button, errorText, Field, Page, Row } from "../../components/ui";
import { t } from "../../lib/i18n";
import { api, useSession } from "../../lib/runtime";
import { DeleteAccount } from "./delete-account";
import { accountFailure } from "./failure";

/** The sentence for a refused handle change; the server's `message` is for developers. */
function handleProblem(error: unknown): string {
	if (error instanceof ApiError) {
		if (error.code === "handle_taken") return t("这个 ID 已经有人用了", "That ID is already taken");
		if (error.code === "handle_reserved") return t("这个 ID 是保留词，换一个", "That ID is reserved");
		if (error.code === "handle_cooldown") {
			const next = typeof error.details?.nextChangeAt === "string" ? new Date(error.details.nextChangeAt) : null;
			return next
				? t(`${next.toLocaleDateString()} 之后才能再改`, `You can change it again after ${next.toLocaleDateString()}`)
				: t("最近刚改过，稍后再改", "You changed it recently. Try again later");
		}
		if (error.code === "invalid_request" && error.details?.field === "handle") {
			return t(
				"6–20 位，小写字母开头，只能用小写字母、数字、- 和 _",
				"6–20 characters, starting with a lowercase letter; lowercase letters, digits, - and _ only",
			);
		}
	}
	return errorText(error);
}

function PrivateId() {
	const { me, refreshMe } = useSession();
	const [open, setOpen] = useState(false);
	const [handle, setHandle] = useState("");
	const [handleBusy, setHandleBusy] = useState(false);
	const handleChange = me?.handleChange;
	if (!me) return null;
	return (
		<View className="mini-card">
			<Row
				title="ID"
				onClick={() => {
					setOpen(!open);
					setHandle("");
				}}
			/>
			{open ? (
				<View>
					{handleChange?.canChange ? (
						<Field
							label={t(`ID（当前 @${me.member.handle}）`, `ID (now @${me.member.handle})`)}
							value={handle}
							onInput={setHandle}
						/>
					) : (
						<View>{me.member.handle}</View>
					)}
					{handleChange && !handleChange.canChange ? (
						<View>
							{t(
								`${new Date(handleChange.nextChangeAt ?? "").toLocaleDateString()} 之后才能再改`,
								`You can change it again after ${new Date(handleChange.nextChangeAt ?? "").toLocaleDateString()}`,
							)}
						</View>
					) : null}
					{handleChange?.canChange && (
						<Button
							loading={handleBusy}
							disabled={!handleChange?.canChange || !handle.trim() || handle.trim() === me.member.handle}
							onClick={() => {
								setHandleBusy(true);
								void (async () => {
									try {
										await api.changeHandle(handle.trim().toLowerCase());
										await refreshMe();
										setHandle("");
										setOpen(false);
										void Taro.showToast({ title: t("已保存", "Saved"), icon: "success" });
									} catch (error) {
										void Taro.showToast({ title: handleProblem(error), icon: "none" });
									} finally {
										setHandleBusy(false);
									}
								})();
							}}
						>
							{t("修改 ID", "Change ID")}
						</Button>
					)}
				</View>
			) : null}
		</View>
	);
}

export default function Account() {
	const { me, refreshMe, signOut } = useSession();
	const [old, setOld] = useState("");
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	return (
		<Page title={t("账号与安全", "Account & security")}>
			<View className="mini-card">
				{me?.signInMethods.map((method) =>
					method.channel === "sms" ? (
						<Row key="sms" title={t("手机号", "Phone")} detail={method.masked} />
					) : (
						<Row key="wechat" title={t("微信（小程序）", "WeChat (mini program)")} detail={t("已绑定", "Linked")} />
					),
				)}
				{me?.hasPassword && <Field label={t("当前密码", "Current password")} value={old} onInput={setOld} password />}
				<Field label={t("新密码", "New password")} value={password} onInput={setPassword} password />
				<Button
					disabled={password.length < 8 || Boolean(me?.hasPassword && !old)}
					loading={busy}
					onClick={() =>
						void action(async () => {
							setBusy(true);
							try {
								await api.setPassword({ newPassword: password, ...(me?.hasPassword ? { currentPassword: old } : {}) });
								await refreshMe();
								setOld("");
								setPassword("");
								void Taro.showToast({ title: t("已保存", "Saved"), icon: "success" });
							} finally {
								setBusy(false);
							}
						})
					}
				>
					{t("保存密码", "Save password")}
				</Button>
			</View>
			<PrivateId />
			<DeleteAccount
				handle={me?.member.handle ?? ""}
				sendCode={async () => (await api.sendDeleteAccountCode()).maskedTarget}
				confirm={async (input) => {
					await api.deleteAccount(input);
					await signOut();
				}}
				onError={(error) => void Taro.showToast({ title: accountFailure(error), icon: "none" })}
			/>
		</Page>
	);
}
