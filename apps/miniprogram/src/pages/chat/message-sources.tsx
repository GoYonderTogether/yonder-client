import { Button, Image, ScrollView, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { runSources, sourceFaviconUrl } from "@yonder/chat-model";
import type { Run } from "@yonder/protocol";
import { useState } from "react";
import { t } from "../../lib/i18n";
import "./message-sources.scss";

function SourceFavicon({ src }: { src: string | null }) {
	const [failed, setFailed] = useState(false);
	const image = failed ? null : src;
	return (
		<View ariaHidden className={`mini-message-source-favicon${image ? "" : " mini-message-source-favicon-fallback"}`}>
			{image ? (
				<Image
					className="mini-message-source-favicon-image"
					mode="aspectFit"
					src={image}
					lazyLoad
					webp
					nativeProps={{ alt: "", referrerPolicy: "no-referrer" }}
					onError={() => setFailed(true)}
				/>
			) : null}
		</View>
	);
}

export function MessageSources({ run }: { run: Run | null | undefined }) {
	const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
	const sources = runSources(run);
	if (!sources.length) return null;
	const open = expandedRunId === run?.id;
	const count = sources.length;
	const visibleRows = Math.min(count, 6);
	const scrollable = count > visibleRows;
	const label = t(`${count} 个来源`, count === 1 ? "1 source" : `${count} sources`);
	return (
		<View className={open ? "mini-muted mini-message-sources-open" : "mini-muted"}>
			<Button
				className="mini-message-sources-toggle"
				ariaLabel={open ? t(`收起${label}`, `Hide ${label}`) : t(`展开${label}`, `Show ${label}`)}
				onClick={() => setExpandedRunId(open ? null : (run?.id ?? null))}
			>
				<Text>{label}</Text>
			</Button>
			{open ? (
				<ScrollView
					className="mini-message-sources-list"
					style={{ height: `calc(var(--text-caption--line-height) * ${visibleRows})` }}
					scrollY={scrollable}
					enhanced
					bounces={false}
					onTouchMove={scrollable ? (event) => event.stopPropagation() : undefined}
				>
					{sources.map((source) => {
						const title = source.title?.trim() || source.site?.trim() || source.url;
						return (
							<Button
								className="mini-message-source"
								key={JSON.stringify(source)}
								ariaLabel={t(`复制链接 ${title}`, `Copy link to ${title}`)}
								onClick={() => void Taro.setClipboardData({ data: source.url })}
							>
								<SourceFavicon src={sourceFaviconUrl(source.url)} />
								<Text className="mini-message-source-title">{title}</Text>
							</Button>
						);
					})}
				</ScrollView>
			) : null}
		</View>
	);
}
