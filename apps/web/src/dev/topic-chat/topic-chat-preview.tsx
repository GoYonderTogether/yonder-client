import { InteractionCard, MessageBubble, MessageRun } from "@yonder/chat-presentation";
import { Button, IconButton, Segmented } from "@yonder/ui-components";
import { ChevronDown, ChevronRight, FileText, GitFork, Reply, RotateCcw, Send, X } from "lucide-react";
import { useRef, useState } from "react";
import {
	buildSimulatedReply,
	createInitialDemoState,
	type DemoState,
	formatClock,
	snippetOf,
	type TopicItem,
	type TopicMessage,
	topicMessageCount,
} from "./topic-chat-data.ts";
import { TopicChatDrawer } from "./topic-chat-drawer.tsx";
import "./topic-chat-preview.css";

interface PendingReply {
	messageId: string;
	sender: "user" | "bot";
	snippet: string;
	topicId?: string;
	detached?: boolean;
}

export default function TopicChatPreviewPage() {
	const [theme, setTheme] = useState<"light" | "dark">(() =>
		document.documentElement.dataset.theme === "dark" ? "dark" : "light",
	);
	const [width, setWidth] = useState<"desktop" | "phone">("desktop");
	const [state, setState] = useState<DemoState>(createInitialDemoState);
	const [openTopic, setOpenTopic] = useState<{ id: string; mode: "chat" | "reader" } | null>(null);
	const [liveOpen, setLiveOpen] = useState(false);
	const [draft, setDraft] = useState("");
	const [pendingReply, setPendingReply] = useState<PendingReply | null>(null);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const mainScrollRef = useRef<HTMLDivElement>(null);

	const mainMessages = state.messages.filter((message) => message.origin === "main");
	const activeTopics = Object.values(state.topics).filter((topic) => topic.status !== "done");
	const runningCount = activeTopics.filter((topic) => topic.status === "running").length;
	const waitingCount = activeTopics.filter((topic) => topic.status === "waiting").length;
	const liveParts = [
		runningCount > 0 ? `${runningCount} 件事进行中` : null,
		waitingCount > 0 ? `${waitingCount} 件等你确认` : null,
	].filter(Boolean);

	const currentTopic = openTopic ? state.topics[openTopic.id] : undefined;
	const currentTopicMessages = openTopic
		? state.messages.filter((message) => message.topicId === openTopic.id && !message.card?.fromTopicSync)
		: [];

	function resetDemo() {
		setState(createInitialDemoState());
		setOpenTopic(null);
		setLiveOpen(false);
		setDraft("");
		setPendingReply(null);
		setHighlightedId(null);
	}

	function jumpToMessage(messageId: string) {
		setHighlightedId(messageId);
		const element = mainScrollRef.current?.querySelector(`[data-main-msg-id="${messageId}"]`);
		element?.scrollIntoView({ block: "center", behavior: "smooth" });
		window.setTimeout(() => setHighlightedId((current) => (current === messageId ? null : current)), 1600);
	}

	function sendInMain() {
		const text = draft.trim();
		if (!text) return;
		const linkedTopicId = pendingReply && !pendingReply.detached ? pendingReply.topicId : undefined;
		const now = formatClock();
		const userId = `m-${Date.now()}-u`;
		const botId = `m-${Date.now()}-b`;
		const replyRef = pendingReply
			? {
					id: pendingReply.messageId,
					sender: pendingReply.sender,
					snippet: pendingReply.snippet,
					...(linkedTopicId ? { topicId: linkedTopicId } : {}),
				}
			: undefined;

		setState((prev) => {
			const userMessage: TopicMessage = {
				id: userId,
				sender: "user",
				origin: "main",
				at: now,
				text,
				...(linkedTopicId ? { topicId: linkedTopicId } : {}),
				...(replyRef ? { replyTo: replyRef } : {}),
			};
			if (linkedTopicId && prev.topics[linkedTopicId]) {
				const sim = buildSimulatedReply({
					topic: prev.topics[linkedTopicId],
					userText: text,
					origin: "main",
					syncToMain: true,
				});
				const botMessage: TopicMessage = {
					id: botId,
					sender: "bot",
					origin: "main",
					at: now,
					topicId: linkedTopicId,
					text: sim.botReplyText,
					...(sim.resultCard ? { card: sim.resultCard } : {}),
					replyTo: { id: userId, sender: "user", snippet: snippetOf(text), topicId: linkedTopicId },
				};
				return {
					topics: { ...prev.topics, [linkedTopicId]: sim.updatedTopic },
					messages: [...prev.messages, userMessage, botMessage],
				};
			}
			const casualBot: TopicMessage = {
				id: botId,
				sender: "bot",
				origin: "main",
				at: now,
				text: "收到，这条先留在主聊里。如果后面需要连续细改，点消息下的「转成事情」就行。",
				...(replyRef ? { replyTo: replyRef } : {}),
			};
			return {
				...prev,
				messages: [...prev.messages, userMessage, casualBot],
			};
		});

		setDraft("");
		setPendingReply(null);
	}

	function sendInTopic(topicId: string, text: string, syncToMain: boolean) {
		const now = formatClock();
		setState((prev) => {
			const topic = prev.topics[topicId];
			if (!topic) return prev;
			const sim = buildSimulatedReply({ topic, userText: text, origin: "topic", syncToMain });
			const userMessage: TopicMessage = {
				id: `t-${Date.now()}-u`,
				sender: "user",
				origin: "topic",
				topicId,
				at: now,
				text,
			};
			const botMessage: TopicMessage = {
				id: `t-${Date.now()}-b`,
				sender: "bot",
				origin: "topic",
				topicId,
				at: now,
				text: sim.botReplyText,
				...(sim.resultCard ? { card: sim.resultCard } : {}),
			};
			const nextMessages = [...prev.messages, userMessage, botMessage];
			if (sim.shouldEmitToMain) {
				nextMessages.push({
					id: `t-${Date.now()}-sync`,
					sender: "bot",
					origin: "main",
					topicId,
					at: now,
					text: sim.resultCard ? `已同步「${topic.title}」的最新版本：` : sim.botReplyText,
					card: sim.resultCard
						? { ...sim.resultCard, fromTopicSync: true }
						: {
								kind: "deliverable",
								title: sim.updatedTopic.deliverable.filename,
								detail: snippetOf(text),
								version: sim.updatedTopic.deliverable.version,
								fromTopicSync: true,
							},
				});
			}
			return {
				topics: { ...prev.topics, [topicId]: sim.updatedTopic },
				messages: nextMessages,
			};
		});
	}

	function renameTopic(topicId: string, title: string) {
		setState((prev) => {
			const topic = prev.topics[topicId];
			if (!topic) return prev;
			return { ...prev, topics: { ...prev.topics, [topicId]: { ...topic, title } } };
		});
	}

	function confirmTripOption(messageId: string, topicId: string, optionId: string) {
		const now = formatClock();
		setState((prev) => {
			const topic = prev.topics[topicId];
			if (!topic) return prev;
			const updatedTopic: TopicItem = {
				...topic,
				status: optionId === "opt-morning" ? "done" : "running",
				statusLine: optionId === "opt-morning" ? "已确认周二 08:15 高铁" : "正在重查周二下午高铁车次",
				steps: topic.steps.map((step) => ({ ...step, state: "done" as const })),
			};
			const updatedMessages = prev.messages.map((message) =>
				message.id === messageId && message.card
					? { ...message, card: { ...message.card, selectedOptionId: optionId } }
					: message,
			);
			updatedMessages.push({
				id: `confirm-${Date.now()}`,
				sender: "bot",
				origin: "main",
				topicId,
				at: now,
				text:
					optionId === "opt-morning"
						? "已按「周二 08:15 高铁」记入杭州行程。"
						: "好的，正在改查周二中午后的高铁班次，稍后给你备选。",
			});
			return {
				topics: { ...prev.topics, [topicId]: updatedTopic },
				messages: updatedMessages,
			};
		});
	}

	function promoteToTopic(message: TopicMessage) {
		const id = `custom-${message.id}`;
		const title = snippetOf(message.text).replace(/…$/, "");
		const now = formatClock();
		const newTopic: TopicItem = {
			id,
			title,
			status: "running",
			statusLine: "刚从主聊转成独立事情",
			steps: [{ id: "p1", label: "归拢主聊原始消息", detail: `已关联 ${message.at} 的对话`, state: "done" }],
			deliverable: {
				filename: `${title}.md`,
				version: 1,
				updatedAt: now,
				summary: "从普通闲聊转出的独立事情，后续追问可在这里集中跟进。",
				sections: [{ id: "p-sec-1", heading: "一、原始对话", body: message.text }],
			},
		};
		setState((prev) => ({
			topics: { ...prev.topics, [id]: newTopic },
			messages: prev.messages.map((item) => (item.id === message.id ? { ...item, topicId: id } : item)),
		}));
		setOpenTopic({ id, mode: "chat" });
	}

	return (
		<main data-theme={theme} className="tc-shell">
			<div className="tc-toolbar">
				<h1 className="tc-toolbar-title">主聊 × 事情联动演示</h1>
				<Segmented
					aria-label="明暗主题"
					value={theme}
					onChange={(value) => setTheme(value === "dark" ? "dark" : "light")}
					options={[
						{ value: "light", label: "浅色" },
						{ value: "dark", label: "深色" },
					]}
				/>
				<Segmented
					aria-label="视图宽度"
					value={width}
					onChange={(value) => setWidth(value === "phone" ? "phone" : "desktop")}
					options={[
						{ value: "desktop", label: "桌面" },
						{ value: "phone", label: "手机" },
					]}
				/>
				<Button size="sm" variant="secondary" onClick={resetDemo}>
					<RotateCcw size={14} aria-hidden />
					<span>重置演示</span>
				</Button>
			</div>

			<div className="tc-stage">
				<div className={`tc-workspace ${width === "phone" ? "is-phone" : ""}`}>
					<section className="tc-main" aria-label="主聊">
						<header className="tc-main-head">
							<span className="tc-bot-avatar" aria-hidden>
								Y
							</span>
							<div className="tc-main-title">
								<strong>Yonder</strong>
								<small>主聊 · 所有事从这里开始</small>
							</div>
						</header>

						{liveParts.length > 0 ? (
							<div className="tc-live-wrap">
								<button
									type="button"
									className="tc-live-bar"
									data-live-bar
									aria-expanded={liveOpen}
									onClick={() => setLiveOpen((open) => !open)}
								>
									<span className={`tc-status-dot ${waitingCount > 0 ? "tc-status-waiting" : ""}`} aria-hidden />
									<span style={{ flex: 1 }}>{liveParts.join(" · ")}</span>
									{liveOpen ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
								</button>
								{liveOpen ? (
									<div className="tc-live-popover" data-live-popover>
										{activeTopics.map((topic) => (
											<button
												key={topic.id}
												type="button"
												className="tc-live-item"
												onClick={() => {
													setOpenTopic({ id: topic.id, mode: "chat" });
													setLiveOpen(false);
												}}
											>
												<span className={`tc-status-dot tc-status-${topic.status}`} aria-hidden />
												<span className="tc-live-item-copy">
													<strong>{topic.title}</strong>
													<small>{topic.statusLine}</small>
												</span>
												<ChevronRight size={15} aria-hidden />
											</button>
										))}
									</div>
								) : null}
							</div>
						) : null}

						<div className="tc-stream" ref={mainScrollRef} data-main-stream>
							{mainMessages.map((message) => {
								const topic = message.topicId ? state.topics[message.topicId] : undefined;
								const count = topic ? topicMessageCount(state.messages, topic.id) : 0;
								const isSelf = message.sender === "user";
								return (
									<div
										key={message.id}
										data-main-msg-id={message.id}
										className={`tc-msg-block ${isSelf ? "is-self" : ""} ${highlightedId === message.id ? "is-highlighted" : ""}`}
									>
										{message.replyTo ? (
											<button
												type="button"
												className="tc-inline-quote"
												onClick={() => jumpToMessage(message.replyTo?.id ?? "")}
											>
												<span>
													{message.replyTo.sender === "user" ? "你" : "Yonder"}: {message.replyTo.snippet}
												</span>
											</button>
										) : null}

										<div className="tc-msg-meta">
											<time>{message.at}</time>
											{message.card?.fromTopicSync && topic ? (
												<button
													type="button"
													className="tc-sync-badge"
													data-from-topic-sync
													onClick={() => setOpenTopic({ id: topic.id, mode: "chat" })}
												>
													来自「{topic.title}」
												</button>
											) : null}
											<button
												type="button"
												className="tc-msg-action"
												data-reply-btn={message.id}
												onClick={() =>
													setPendingReply({
														messageId: message.id,
														sender: message.sender,
														snippet: snippetOf(message.text),
														...(message.topicId ? { topicId: message.topicId } : {}),
													})
												}
											>
												<Reply size={12} aria-hidden />
												<span>回复</span>
											</button>
											{!topic && message.sender === "user" ? (
												<button
													type="button"
													className="tc-msg-action"
													data-promote-btn={message.id}
													onClick={() => promoteToTopic(message)}
												>
													<GitFork size={12} aria-hidden />
													<span>转成事情</span>
												</button>
											) : null}
										</div>

										<MessageRun as="div" self={isSelf}>
											<MessageBubble as="div" self={isSelf}>
												{message.text}
											</MessageBubble>
											{message.card?.kind === "deliverable" && topic ? (
												<InteractionCard
													as="div"
													glyph={<FileText size={16} aria-hidden />}
													title={message.card.title}
													detail={message.card.detail}
													marker={`v${message.card.version ?? topic.deliverable.version}`}
													onOpen={() => setOpenTopic({ id: topic.id, mode: "reader" })}
												/>
											) : null}
											{message.card?.kind === "confirm" && topic && message.card.options ? (
												<InteractionCard
													as="div"
													title={message.card.title}
													detail={message.card.detail}
													marker={message.card.selectedOptionId ? "已处理" : "等你确认"}
												>
													<div className="tc-confirm-actions">
														{message.card.options.map((option) => (
															<Button
																key={option.id}
																size="sm"
																variant={
																	message.card?.selectedOptionId === option.id
																		? "primary"
																		: option.id === "opt-morning" && !message.card?.selectedOptionId
																			? "primary"
																			: "secondary"
																}
																disabled={Boolean(message.card?.selectedOptionId)}
																onClick={() => confirmTripOption(message.id, topic.id, option.id)}
															>
																{option.label}
															</Button>
														))}
													</div>
												</InteractionCard>
											) : null}
										</MessageRun>

										{topic ? (
											<button
												type="button"
												className={`tc-topic-pill ${openTopic?.id === topic.id ? "is-active" : ""}`}
												data-topic-pill={topic.id}
												onClick={() => setOpenTopic({ id: topic.id, mode: "chat" })}
											>
												<span>
													{topic.title} · {count} 条对话
												</span>
												<ChevronRight size={13} aria-hidden />
											</button>
										) : null}
									</div>
								);
							})}
						</div>

						<div className="tc-composer">
							{pendingReply ? (
								<div className="tc-quote-draft" data-main-quote-draft>
									<span className="tc-quote-draft-text">
										<strong>{pendingReply.sender === "user" ? "回复你" : "回复 Yonder"}</strong> {pendingReply.snippet}
									</span>
									{pendingReply.topicId && !pendingReply.detached && state.topics[pendingReply.topicId] ? (
										<span className="tc-route-pill" data-route-pill>
											<span>→ {state.topics[pendingReply.topicId]?.title}</span>
											<button
												type="button"
												className="tc-route-detach"
												aria-label="取消归入该事情"
												onClick={() => setPendingReply((current) => (current ? { ...current, detached: true } : null))}
											>
												<X size={12} aria-hidden />
											</button>
										</span>
									) : null}
									<IconButton size="sm" aria-label="取消回复" onClick={() => setPendingReply(null)}>
										<X size={14} aria-hidden />
									</IconButton>
								</div>
							) : null}
							<form
								className="tc-composer-form"
								onSubmit={(event) => {
									event.preventDefault();
									sendInMain();
								}}
							>
								<input
									className="tc-composer-input"
									value={draft}
									onChange={(event) => setDraft(event.target.value)}
									placeholder="和 Yonder 说话，或点任意消息回复…"
									aria-label="主聊输入框"
								/>
								<Button size="sm" type="submit" disabled={!draft.trim()}>
									<Send size={14} aria-hidden />
									<span>发送</span>
								</Button>
							</form>
						</div>
					</section>

					{currentTopic ? (
						<TopicChatDrawer
							topic={currentTopic}
							messages={currentTopicMessages}
							initialMode={openTopic?.mode ?? "chat"}
							onClose={() => setOpenTopic(null)}
							onRename={renameTopic}
							onSend={sendInTopic}
						/>
					) : null}
				</div>
			</div>
		</main>
	);
}
