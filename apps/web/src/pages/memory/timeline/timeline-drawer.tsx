import { MessageRun } from "@yonder/chat-presentation";
import type { BrandId } from "@yonder/protocol";
import { Avatar, BrandIcon } from "@yonder/ui-components";
import { Overlay, useLayoutMode, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StaticMessageBubble } from "../../static-message-bubble.tsx";
import "./timeline-drawer.css";

export interface DrawerLine {
	id: string;
	at: string;
	who: string;
	text: ReactNode;
	action?: ReactNode;
	self?: boolean;
	avatarUrl?: string;
	avatar?: ReactNode;
}

/** Only render supplied lines. A timeline citation may have the quote but no chat history. */
export function ChatDrawer({
	title,
	brand,
	icon,
	footer,
	lines,
	anchor,
	onClose,
}: {
	title: string;
	brand?: BrandId | undefined;
	icon?: ReactNode;
	footer?: ReactNode;
	lines: DrawerLine[];
	anchor: string;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const target = useRef<HTMLLIElement>(null);
	const mode = useLayoutMode(useRef(document.documentElement), undefined, useShellChrome().desktop);
	const scrollTarget = lines[0]?.id !== anchor && lines.some((line) => line.id === anchor) ? anchor : null;
	useEffect(() => {
		if (scrollTarget) target.current?.scrollIntoView({ block: "nearest" });
	}, [scrollTarget]);

	return (
		<Overlay
			open
			mode={mode}
			mobilePresentation="sheet"
			size="small"
			title={title}
			footer={footer}
			closeLabel={t("app.close")}
			onClose={onClose}
		>
			<ol className="tl-drawer-lines">
				{lines.map((line) => {
					const self = line.self === true;
					const source = icon ?? (brand ? <BrandIcon name={brand} size={line.who ? 16 : 32} /> : null);
					return (
						<li key={line.id} ref={line.id === anchor ? target : null} aria-current={line.id === anchor}>
							<MessageRun
								as="div"
								self={self}
								avatar={
									line.who ? (
										<span className="tl-line-avatar">
											{line.avatar ?? <Avatar name={line.who} src={line.avatarUrl} />}
											{source ? <span className="tl-line-badge">{source}</span> : null}
										</span>
									) : (
										source
									)
								}
								sender={
									<div className="tl-line-who">
										{line.who ? <span>{line.who}</span> : null}
										<time>{line.at}</time>
									</div>
								}
							>
								<StaticMessageBubble self={self}>
									<span className="message-content" data-selectable>
										{line.text}
									</span>
								</StaticMessageBubble>
								{line.action}
							</MessageRun>
						</li>
					);
				})}
			</ol>
		</Overlay>
	);
}
