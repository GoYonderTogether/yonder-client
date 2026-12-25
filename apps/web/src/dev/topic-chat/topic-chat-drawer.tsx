import { InteractionCard, MessageBubble, MessageRun } from "@yonder/chat-presentation";
import { Button, Checkbox, IconButton } from "@yonder/ui-components";
import { Check, ChevronDown, ChevronRight, CircleDot, FileText, Pencil, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TopicItem, TopicMessage } from "./topic-chat-data.ts";
import { TopicChatReader } from "./topic-chat-reader.tsx";

export interface DrawerQuote {
	label: string;
	text: string;
}

export function TopicChatDrawer({
	topic,
	messages,
	initialMode = "chat",
	onClose,
	onRename,
	onSend,
}: {
	topic: TopicItem;
	messages: readonly TopicMessage[];
	initialMode?: "chat" | "reader";
	onClose: () => void;
	onRename: (topicId: string, title: string) => void;
	onSend: (topicId: string, text: string, syncToMain: boolean) => void;
}) {
	const [mode, setMode] = useState<"chat" | "reader">(initialMode);
	const [progressOpen, setProgressOpen] = useState(false);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(topic.title);
	const [draft, setDraft] = useState("");
	const [syncToMain, setSyncToMain] = useState(false);
	const [sectionQuote, setSectionQuote] = useState<DrawerQuote | null>(null);
	const scrollRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		setTitleDraft(topic.title);
		setEditingTitle(false);
		setMode(initialMode);
	}, [topic.title, initialMode]);

	// Keep the latest message visible when the drawer opens or a turn is added.
	const messageCount = messages.length;
	useEffect(() => {
		if (mode === "chat" && messageCount > 0 && scrollRef.current) {
			scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
		}
	}, [mode, messageCount]);

	function submit(overrideText?: string) {
		const raw = (overrideText ?? draft).trim();
		if (!raw) return;
		const finalText = sectionQuote && !overrideText ? `针对「${sectionQuote.label}」：${raw}` : raw;
		onSend(topic.id, finalText, syncToMain);
		if (!overrideText) {
			setDraft("");
			setSectionQuote(null);
		}
	}

	const statusTone = topic.status === "done" ? "done" : topic.status === "waiting" ? "waiting" : "running";
	const stepSummary =
		topic.status === "done"
			? `已完成 · 查看 ${topic.steps.length} 步记录`
			: topic.status === "waiting"
				? `等你确认 · 查看 ${topic.steps.length} 步记录`
				: `${topic.statusLine} · 查看步骤`;

	return (
		<aside className="tc-drawer" aria-label={topic.title} data-topic-drawer>
			<header className="tc-drawer-head">
				<div className="tc-drawer-title-row">
					{editingTitle ? (
						<form
							className="tc-title-form"
							onSubmit={(event) => {
								event.preventDefault();
								const next = titleDraft.trim();
								if (next) onRename(topic.id, next);
								setEditingTitle(false);
							}}
						>
							<input
								className="tc-title-input"
								value={titleDraft}
								onChange={(event) => setTitleDraft(event.target.value)}
								aria-label="修改事情名称"
							/>
							<Button size="sm" type="submit">
								保存
							</Button>
						</form>
					) : (
						<div className="tc-drawer-heading">
							<h2>{topic.title}</h2>
							<IconButton
								size="sm"
								aria-label="重命名"
								onClick={() => {
									setTitleDraft(topic.title);
									setEditingTitle(true);
								}}
							>
								<Pencil size={14} aria-hidden />
							</IconButton>
						</div>
					)}
					<IconButton size="sm" aria-label="关闭右侧面板" onClick={onClose}>
						<X size={18} aria-hidden />
					</IconButton>
				</div>

				<button
					type="button"
					className="tc-pinned-doc"
					data-pinned-deliverable
					onClick={() => setMode((current) => (current === "reader" ? "chat" : "reader"))}
				>
					<FileText size={16} aria-hidden />
					<span className="tc-pinned-doc-main">
						<strong>{topic.deliverable.filename}</strong>
						<small>{mode === "reader" ? `正在阅读 · v${topic.deliverable.version}` : "点击阅读 / 划段提修改"}</small>
					</span>
					<ChevronRight size={15} aria-hidden />
				</button>

				<button
					type="button"
					className="tc-progress-toggle"
					data-progress-toggle
					aria-expanded={progressOpen}
					onClick={() => setProgressOpen((open) => !open)}
				>
					<span className={`tc-status-dot tc-status-${statusTone}`} aria-hidden />
					<span className="tc-progress-text">{stepSummary}</span>
					{progressOpen ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
				</button>

				{progressOpen ? (
					<ol className="tc-step-list" data-progress-steps>
						{topic.steps.map((step) => (
							<li key={step.id} className={`tc-step tc-step-${step.state}`}>
								<span className="tc-step-icon" aria-hidden>
									{step.state === "done" ? <Check size={13} /> : <CircleDot size={13} />}
								</span>
								<div>
									<strong>{step.label}</strong>
									<small>{step.detail}</small>
								</div>
							</li>
						))}
					</ol>
				) : null}
			</header>

			{mode === "reader" ? (
				<TopicChatReader
					topicTitle={topic.title}
					doc={topic.deliverable}
					onBack={() => setMode("chat")}
					onQuoteSection={(label, text) => {
						setSectionQuote({ label, text });
						setMode("chat");
					}}
				/>
			) : (
				<>
					<div className="tc-drawer-stream" ref={scrollRef} data-topic-stream>
						{messages.map((message) => (
							<div
								key={message.id}
								className={`tc-drawer-item ${message.sender === "user" ? "is-self" : ""}`}
								data-origin={message.origin}
							>
								<div className="tc-origin-row">
									<span className={`tc-origin-tag ${message.origin === "main" ? "is-main" : ""}`}>
										{message.origin === "main" ? "主聊" : "当前事情"}
									</span>
									<time>{message.at}</time>
								</div>
								<MessageRun as="div" self={message.sender === "user"}>
									<MessageBubble as="div" self={message.sender === "user"}>
										{message.text}
									</MessageBubble>
									{message.card?.kind === "deliverable" ? (
										<InteractionCard
											as="div"
											glyph={<FileText size={16} aria-hidden />}
											title={message.card.title}
											detail={message.card.detail}
											marker={`v${message.card.version ?? topic.deliverable.version}`}
											onOpen={() => setMode("reader")}
										/>
									) : null}
								</MessageRun>
							</div>
						))}
					</div>

					<div className="tc-drawer-composer">
						{sectionQuote ? (
							<div className="tc-quote-draft">
								<span className="tc-quote-draft-text">
									<strong>{sectionQuote.label}</strong> {sectionQuote.text}
								</span>
								<IconButton size="sm" aria-label="取消引用" onClick={() => setSectionQuote(null)}>
									<X size={14} aria-hidden />
								</IconButton>
							</div>
						) : null}
						{topic.id === "quote-sheet" && topic.deliverable.version === 1 ? (
							<div className="tc-quick-row">
								<button type="button" className="tc-quick-chip" onClick={() => submit("把总预算改成 5 万，出一版终稿")}>
									试一句：把总预算改成 5 万，出一版终稿
								</button>
							</div>
						) : null}
						<form
							className="tc-composer-form"
							onSubmit={(event) => {
								event.preventDefault();
								submit();
							}}
						>
							<input
								className="tc-composer-input"
								value={draft}
								onChange={(event) => setDraft(event.target.value)}
								placeholder={`接着聊「${topic.title}」…`}
								aria-label="在当前事情里发消息"
							/>
							<Button size="sm" type="submit" disabled={!draft.trim()}>
								<Send size={14} aria-hidden />
								<span>发送</span>
							</Button>
						</form>
						<div className="tc-sync-option">
							<Checkbox checked={syncToMain} onChange={(event) => setSyncToMain(event.target.checked)}>
								同时发回主聊
							</Checkbox>
						</div>
					</div>
				</>
			)}
		</aside>
	);
}
