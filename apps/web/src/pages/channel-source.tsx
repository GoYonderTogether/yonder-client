import type { ChannelProvider } from "@yonder/protocol";
import { Avatar, type AvatarProps, BrandIcon } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";

/** Channel identity comes from delivery metadata, never from the message text or profile name. */
export function ChannelBadge({ source, onAvatar = false }: { source: ChannelProvider; onAvatar?: boolean }) {
	const { t } = useTranslation();
	const position = onAvatar ? "bottom-0 end-0 translate-x-1/4 translate-y-1/4" : "left-0 top-0";
	return (
		<BrandIcon
			name={source}
			title={t("channels.via", { channel: t(`channels.${source}`) })}
			size={14}
			className={`pointer-events-none absolute ${position} bg-[var(--color-bg-page)] ring-1 ring-[var(--color-bg-page)]`}
		/>
	);
}

export function SourceAvatar({ source, ...avatar }: AvatarProps & { source?: ChannelProvider | undefined }) {
	if (!source) return <Avatar {...avatar} />;
	return (
		<span className="relative inline-flex shrink-0">
			<Avatar {...avatar} />
			<ChannelBadge source={source} onAvatar />
		</span>
	);
}
