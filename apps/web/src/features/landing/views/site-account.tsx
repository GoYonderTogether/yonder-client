import { Menu } from "@yonder/ui-components";
import { CircleUserRound } from "lucide-react";
import { useState } from "react";
import { type SiteAccount, sitePost } from "../site-session.ts";
import "./site-account.css";

export function SiteAccountMenu({
	account,
	en,
	login,
}: {
	account: SiteAccount | null | undefined;
	en: boolean;
	login: boolean;
}) {
	const [failed, setFailed] = useState(false);
	if (!account)
		return account === null && login ? (
			<a className="site-account" href="/login">
				{en ? "Sign in" : "登录"}
			</a>
		) : null;
	async function signOut() {
		const res = await sitePost("sign-out").catch(() => null);
		if (!res?.ok) return setFailed(true);
		location.replace(location.pathname + location.search);
	}
	return (
		<Menu
			label={account.maskedPhone}
			items={[
				{ id: "account", label: account.maskedPhone, disabled: true },
				{ id: "quota", label: en ? "Membership and points" : "会员与点数" },
				{ id: "logout", label: failed ? (en ? "Retry sign out" : "重试退出") : en ? "Sign out" : "退出登录" },
			]}
			onSelect={(id) => {
				if (id === "quota") location.assign("/me/quota");
				if (id === "logout") void signOut();
			}}
			trigger={(props) => (
				<button type="button" {...props} className="site-account" aria-label={account.maskedPhone}>
					<CircleUserRound size={18} aria-hidden />
					<span>{account.maskedPhone}</span>
				</button>
			)}
		/>
	);
}
