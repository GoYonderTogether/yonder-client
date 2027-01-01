import "./styles.css";
import "./message.css";
import "./option-card.css";
import "./interaction-card.css";

export {
	type CardOption,
	type ChatHost,
	cardOptions,
	InteractionCard,
	InteractionCardActions,
	useQuestionCountdown,
} from "./interaction-card.tsx";

import { type MarkdownToJSX, parser, RuleType } from "markdown-to-jsx";
import { type JSX, type ReactNode, type Ref, useEffect, useReducer } from "react";
import type { ChatHost } from "./interaction-card.tsx";

type Props = { as: ChatHost; children: ReactNode };

const MINUTE_MS = 60_000;
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function MessageTime({
	at,
	locale,
	atStart,
	render,
}: {
	at: Date;
	locale: "zh-CN" | "en";
	atStart: boolean;
	render: (text: string) => JSX.Element;
}) {
	const [, tick] = useReducer((value: number) => value + 1, 0);
	const now = new Date();
	const minutesAgo = Math.floor((now.getTime() - at.getTime()) / MINUTE_MS);
	const isRecent = minutesAgo >= -2 && minutesAgo < 10;
	const isToday = at.toDateString() === now.toDateString();
	const waitingForStart = atStart && minutesAgo < 5;
	const nextChange =
		waitingForStart || isRecent
			? at.getTime() + Math.max(atStart ? 5 : 2, minutesAgo + 1) * MINUTE_MS
			: isToday
				? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
				: null;
	useEffect(() => {
		if (nextChange === null) return;
		const timer = setTimeout(tick, Math.max(0, nextChange - Date.now()));
		return () => clearTimeout(timer);
	}, [nextChange]);
	if (waitingForStart) return null;
	if (isRecent) {
		if (minutesAgo < 2) return render(locale === "zh-CN" ? "刚刚" : "Just now");
		return render(locale === "zh-CN" ? `${minutesAgo} 分钟前` : `${minutesAgo} minutes ago`);
	}
	const hours = String(at.getHours()).padStart(2, "0");
	const minutes = String(at.getMinutes()).padStart(2, "0");
	const time = `${hours}:${minutes}`;
	if (isToday) return render(`${locale === "zh-CN" ? "今天" : "Today"} ${time}`);
	if (locale === "zh-CN")
		return render(`${at.getMonth() + 1}月${at.getDate()}日 周${"日一二三四五六"[at.getDay()]} ${time}`);
	return render(`${WEEKDAYS_EN[at.getDay()]}, ${MONTHS_EN[at.getMonth()]} ${at.getDate()} ${time}`);
}

export function MessageRun({
	as: Element,
	self,
	avatar,
	sender,
	identity,
	senderId,
	children,
}: Props & { self: boolean; avatar?: ReactNode; sender?: ReactNode; identity?: ReactNode; senderId?: string }) {
	return (
		<Element
			data-message-run={senderId}
			data-run-sender={self ? "self" : "other"}
			className={`message-run${self ? " message-run-outgoing" : ""}${identity ? " message-run-with-profile" : ""}`}
		>
			{identity}
			{avatar ? (
				<Element data-message-sender-avatar className="message-run-avatar">
					{avatar}
				</Element>
			) : null}
			<Element className="message-run-messages">
				{sender}
				{children}
			</Element>
		</Element>
	);
}
export function MessageBubble({ as: Element, self, children, menu }: Props & { self: boolean; menu?: boolean }) {
	return (
		<Element
			tabIndex={menu ? 0 : undefined}
			aria-haspopup={menu ? "menu" : undefined}
			className={`message-bubble ${self ? "message-bubble-outgoing" : "message-bubble-incoming"}`}
		>
			{children}
		</Element>
	);
}
/**
 * A line the chat draws that nobody said: a group change, a memory note or a failed reply. Centred,
 * caption sized, with no avatar and no bubble, so it never reads as a message from the Bot. An
 * action (retry, top up) sits inline after the sentence; `tone="action"` is the only tone that takes
 * the warning colour, because it names something the owner can fix.
 */
export function SystemNotice({
	as: Element,
	tone = "quiet",
	role,
	messageId,
	children,
	action,
}: Props & {
	tone?: "quiet" | "action";
	/** `note` for a fact, `alert` for something that just changed. */
	role?: "note" | "alert";
	/** The failed reply this line stands for, so a test or a link can find it. */
	messageId?: string;
	action?: ReactNode;
}) {
	return (
		<Element
			data-message-system
			data-message-id={messageId}
			role={role}
			className={`system-notice system-notice-${tone}`}
		>
			<Element className="system-notice-row">
				<Element className={`system-notice-text system-notice-text-${tone}`}>{children}</Element>
				{action ? <Element className="system-notice-slot">{action}</Element> : null}
			</Element>
		</Element>
	);
}
export function MessageAttachmentsFrame({ as: Element, self, children }: Props & { self: boolean }) {
	return <Element className={`message-attachments ${self ? "message-attachments-self" : ""}`}>{children}</Element>;
}
export function AttachmentTile({
	as: Element,
	children,
	elementRef,
	id,
}: Props & { elementRef?: Ref<HTMLDivElement>; id?: string }) {
	return (
		<Element ref={elementRef as never} data-attachment-id={id} className="message-attachment">
			{children}
		</Element>
	);
}
export function ComposerFrame({ as: Element, children, dragging }: Props & { dragging?: boolean }) {
	return <Element className={`composer-box ${dragging ? "composer-dragging" : ""}`}>{children}</Element>;
}
export function ComposerLayout({
	as: Element,
	expanded,
	modelPicker,
	children,
}: Props & { expanded: boolean; modelPicker?: boolean }) {
	return (
		<Element
			className={`composer-layout ${expanded ? "composer-expanded" : ""}${modelPicker ? " composer-with-model" : ""}`}
		>
			{children}
		</Element>
	);
}
export function UploadTile({ as: Element, children, name, kind }: Props & { name?: string; kind?: string }) {
	return (
		<Element
			className={kind === "image" || kind === "video" ? "composer-file composer-file-media" : "composer-file"}
			data-attachment-name={name}
			data-preview-kind={kind}
		>
			{children}
		</Element>
	);
}
export const messageMarkdownOptions = { disableParsingRawHTML: true } as const;
export function parseMessage(body: string, options: MarkdownToJSX.Options = {}) {
	return parser(body, { ...options, ...messageMarkdownOptions });
}

/** Markdown escapes can split a single printed path across adjacent text nodes. */
export function mapMessageText(
	nodes: MarkdownToJSX.ASTNode[],
	map: (text: string, inlineCode: boolean) => MarkdownToJSX.ASTNode[],
): MarkdownToJSX.ASTNode[] {
	const result: MarkdownToJSX.ASTNode[] = [];
	for (const [index, node] of nodes.entries()) {
		if (node.type === RuleType.text) {
			if (nodes[index - 1]?.type === RuleType.text) continue;
			let text = node.text;
			for (let next = index + 1; nodes[next]?.type === RuleType.text; next++) {
				text += (nodes[next] as MarkdownToJSX.TextNode).text;
			}
			result.push(...map(text, false));
		} else if (node.type === RuleType.codeInline) {
			result.push(...map(node.text, true));
		} else if (node.type === RuleType.orderedList || node.type === RuleType.unorderedList) {
			result.push({ ...node, items: node.items.map((item) => mapMessageText(item, map)) });
		} else if (node.type === RuleType.table) {
			const row = (cells: MarkdownToJSX.ASTNode[][]) => cells.map((cell) => mapMessageText(cell, map));
			result.push({ ...node, header: row(node.header), cells: node.cells.map(row) });
		} else if ("children" in node && Array.isArray(node.children) && node.type !== RuleType.link) {
			result.push({ ...node, children: mapMessageText(node.children, map) });
		} else {
			result.push(node);
		}
	}
	return result;
}
