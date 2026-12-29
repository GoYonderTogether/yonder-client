import { Aperture, Share } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	canShareNatively,
	fitsWechat,
	openWechatShare,
	type ShareContent,
	type ShareScene,
	shareNatively,
	wechatAvailable,
} from "../../lib/external-share.ts";
import "./share-actions.css";
import wechat from "./wechat.svg";

export function ShareActions({
	content,
	disabled,
	onBusy,
	onFailure,
	onFallback,
}: {
	content: ShareContent;
	disabled: boolean;
	onBusy: (busy: boolean) => void;
	onFailure: () => void;
	onFallback?: () => void;
}) {
	const { t } = useTranslation();
	const [available, setAvailable] = useState(false);
	useEffect(() => {
		void wechatAvailable().then(setAvailable);
	}, []);
	const direct = available && fitsWechat(content);
	async function share(scene?: ShareScene) {
		onBusy(true);
		try {
			if (scene) await openWechatShare(scene, content);
			else await shareNatively(content);
		} catch {
			onFailure();
		} finally {
			onBusy(false);
		}
	}
	const icon = (
		<span>
			<img width="22" height="22" src={wechat} alt="" />
		</span>
	);
	return (
		<>
			{direct ? (
				<>
					<button type="button" disabled={disabled} onClick={() => void share("session")}>
						{icon}
						{t("chat.wechatFriends")}
					</button>
					<button type="button" disabled={disabled} onClick={() => void share("timeline")}>
						<span>
							<Aperture size={21} />
						</span>
						{t("chat.wechatMoments")}
					</button>
				</>
			) : onFallback ? (
				<button type="button" disabled={disabled} onClick={onFallback}>
					{icon}
					{t("inviteExperience.wechat")}
				</button>
			) : null}
			{!onFallback && canShareNatively() && (
				<button type="button" disabled={disabled} onClick={() => void share()}>
					<span>
						<Share size={21} />
					</span>
					{t("chat.systemShare")}
				</button>
			)}
		</>
	);
}
