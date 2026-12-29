import { useDragScroll } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Aperture } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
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
import { ShareGlyph } from "./action-glyphs.ts";
import "./share-actions.css";
import wechat from "./wechat.svg";

export function ShareStrip({ children, className = "" }: { children: ReactNode; className?: string }) {
	return (
		<div className={`share-strip ${className}`} ref={useDragScroll<HTMLDivElement>("x")}>
			{children}
		</div>
	);
}

export function ShareItem({
	icon,
	label,
	disabled,
	onClick,
	selected,
}: {
	icon: ReactNode;
	label: string;
	disabled?: boolean;
	onClick: () => void;
	selected?: boolean | undefined;
}) {
	return (
		<button type="button" disabled={disabled} onClick={onClick} aria-pressed={selected} title={label}>
			<span className="share-icon">{icon}</span>
			<span className="share-label">{label}</span>
		</button>
	);
}

type ShareProps = {
	content: ShareContent;
	disabled: boolean;
	onBusy: (busy: boolean) => void;
	onFailure: () => void;
};

export function SystemShareAction({ content, disabled, onBusy, onFailure }: ShareProps) {
	const { t } = useTranslation();
	if (!canShareNatively()) return null;
	return (
		<ShareItem
			label={t("chat.systemShare")}
			icon={<ShareGlyph size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
			disabled={disabled}
			onClick={() => {
				onBusy(true);
				void shareNatively(content)
					.catch(onFailure)
					.finally(() => onBusy(false));
			}}
		/>
	);
}

export function ShareActions({
	content,
	disabled,
	onBusy,
	onFailure,
	onFallback,
}: ShareProps & { onFallback: () => void }) {
	const { t } = useTranslation();
	const [available, setAvailable] = useState(false);
	useEffect(() => {
		void wechatAvailable().then(setAvailable);
	}, []);
	const direct = available && fitsWechat(content);
	async function share(scene: ShareScene) {
		onBusy(true);
		try {
			await openWechatShare(scene, content);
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
	if (!direct)
		return (
			<button type="button" disabled={disabled} onClick={onFallback}>
				{icon}
				{t("inviteExperience.wechat")}
			</button>
		);
	return (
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
	);
}
