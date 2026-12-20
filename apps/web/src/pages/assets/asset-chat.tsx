import { parseMessage } from "@yonder/chat-presentation";
import type { Attachment } from "@yonder/protocol";
import { type CachedMessage, useMemoryFile, useMessages, usePerson, useSendMessage } from "@yonder/ui-data";
import { ArrowLeft, ArrowUp, Search, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useChatDraft } from "../../app/use-chat-draft.ts";
import { useObjectUrl } from "../../lib/use-object-url.ts";
import { useAttachmentBlob } from "../../preview/use-attachment-blob.ts";
import { BotMotion } from "../bot-motion.tsx";
import { ConnectorRequestCard } from "../connector-request-card.tsx";
import { MessageContent } from "../message-content.tsx";
import { type MemorySource, messageSourceGroups } from "../message-source-groups.ts";
import "./asset-chat.css";

interface Props {
	conversationId: string;
	close: () => void;
	readOnly: boolean;
}

// Use the chat's non-interactive search rendering. Links in replies and quotes stay text here.
const Text = memo(function Text({ body, owner = false }: { body: string; owner?: boolean }) {
	return (
		<MessageContent
			body={body}
			fromPerson={owner}
			searchPreview={{ nodes: parseMessage(body), highlight: (_, text) => text }}
		/>
	);
});

function Picture({ file }: { file: Attachment }) {
	const image = useAttachmentBlob(file, "thumb", false);
	const original = useAttachmentBlob(file, "original", false);
	const [expanded, setExpanded] = useState(false);
	const url = useObjectUrl((expanded && original.blob) || image.blob);
	useEffect(() => {
		void image.load();
	}, [image.load]);
	return (
		<button
			type="button"
			className="ac-photo"
			aria-expanded={expanded}
			onClick={() => {
				if (!expanded) void original.load();
				setExpanded(!expanded);
			}}
		>
			{url ? <img src={url} alt={file.name} /> : image.error ? "查看原图" : "正在加载照片…"}
			{expanded && original.error && <span>原图暂不可用</span>}
		</button>
	);
}

function DocumentDownload({ file }: { file: Attachment }) {
	const original = useAttachmentBlob(file, "original", false);
	const [state, setState] = useState<"ready" | "loading" | "failed">("ready");
	async function download() {
		setState("loading");
		try {
			const blob = await original.load();
			if (!blob) return setState("failed");
			const { downloadAttachment } = await import("../../preview/attachment-preview.tsx");
			downloadAttachment({ ...file, blob });
			setState("ready");
		} catch {
			setState("failed");
		}
	}
	return (
		<div>
			<button className="ac-download" type="button" disabled={state === "loading"} onClick={download}>
				{state === "loading" ? "正在读取" : "下载附件"} · {file.name}
			</button>
			{state === "failed" && <p role="status">附件暂不可用，请稍后重试。</p>}
		</div>
	);
}

function Files({ files }: { files: Attachment[] }) {
	return files.map((file) =>
		file.mimeType.startsWith("image/") && file.mimeType !== "image/svg+xml" ? (
			<Picture key={file.id} file={file} />
		) : (
			<DocumentDownload key={file.id} file={file} />
		),
	);
}

function FileOriginal({ path }: { path: string }) {
	const file = useMemoryFile(path);
	if (file.isError) return <p role="status">原文暂不可用。</p>;
	if (!file.data) return <p role="status">正在读取…</p>;
	return file.data.content.trim() ? <Text body={file.data.content} /> : <p>这份资料没有正文。</p>;
}

function MessageOriginal({ conversationId, id }: { conversationId: string; id: string }) {
	const { data, isFetching, isError, hasNextPage, fetchNextPage } = useMessages(conversationId);
	const pages = data?.pages ?? [];
	const row = pages.flatMap((p) => p.items).find((m) => m.conversationId === conversationId && m.id === id);
	const [through, setThrough] = useState(() => pages.length + 3);
	const paused = pages.length >= through;
	useEffect(() => {
		if (!row && !paused && hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false });
	}, [row, paused, hasNextPage, isFetching, isError, fetchNextPage]);
	if (!row && !isError && paused && hasNextPage && !isFetching)
		return (
			<button type="button" onClick={() => setThrough(pages.length + 3)}>
				继续往前查找原消息
			</button>
		);
	if (!row && !isError && (hasNextPage || isFetching)) return <p role="status">正在查找原消息…</p>;
	if (!row || (!row.body?.trim() && !row.attachments.length) || row.recalled || row.outwardDraft || row.type !== "text")
		return <p role="status">原消息暂不可用。</p>;
	return (
		<>
			<time dateTime={row.createdAt}>{formatDate(row.createdAt)}</time>
			{row.body?.trim() && <Text body={row.body} owner={row.senderKind === "person"} />}
			<Files files={row.attachments} />
		</>
	);
}

function References({ message }: { message: CachedMessage }) {
	const [selected, setSelected] = useState<MemorySource>();
	const { groups } = messageSourceGroups(message.run);
	const entries = groups
		.flatMap(([, items]) => items)
		.filter((item) => item.kind !== "web")
		.filter((item) => item.source.path || (item.source.messageId && item.source.conversationId));
	if (!entries.length) return null;
	return (
		<details
			className="ac-references"
			onToggle={(event) => {
				if (!event.currentTarget.open) setSelected(undefined);
			}}
		>
			<summary>查看来源 · {entries.length}</summary>
			{entries.map(({ source, key }, index) => (
				<button
					type="button"
					key={key}
					aria-pressed={selected === source}
					onClick={() => setSelected(selected === source ? undefined : source)}
				>
					{index + 1}. {source.title}
				</button>
			))}
			{selected && (
				<div className="ac-original">
					{selected.path ? (
						<FileOriginal path={selected.path} />
					) : selected.messageId && selected.conversationId ? (
						<MessageOriginal
							key={selected.messageId}
							id={selected.messageId}
							conversationId={selected.conversationId}
						/>
					) : null}
				</div>
			)}
		</details>
	);
}

const date = new Intl.DateTimeFormat("zh-CN", {
	year: "numeric",
	month: "short",
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
});
const formatDate = (iso: string) => date.format(new Date(iso));

const Entry = memo(function Entry({ message: m, readOnly }: { message: CachedMessage; readOnly: boolean }) {
	const owner = m.senderKind === "person";
	const waiting = !readOnly && !owner && (m.streaming || m.run?.status === "queued" || m.run?.status === "running");
	const request = !readOnly && !owner && m.connectorRequestId;
	const [expanded, setExpanded] = useState(false);
	const reply = !m.replyTo?.missing && !m.replyTo?.recalled && (m.replyTo?.id || m.replyToId);
	const failed = !owner && m.run?.status === "failed";

	return (
		<article className={owner ? "ac-owner" : "ac-bot"} data-message-id={m.id}>
			<time dateTime={m.createdAt}>
				{owner ? "我" : "Yonder Bot"} · {formatDate(m.createdAt)}
			</time>
			{reply && (
				<blockquote>
					<button className="ac-quote" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
						{expanded ? "收起原文" : "查看原文"}
						{m.replyTo?.snippet && ` · ${m.replyTo.snippet}`}
					</button>
					{expanded && (
						<div className="ac-original">
							<MessageOriginal key={reply} conversationId={m.conversationId} id={reply} />
						</div>
					)}
				</blockquote>
			)}
			{m.body?.trim() && <Text body={m.body} owner={owner} />}
			<Files files={m.attachments} />
			{request && <ConnectorRequestCard id={request} />}
			{!owner && !waiting && <References message={m} />}
			{!readOnly && waiting && !m.body?.trim() && <p role="status">{m.run?.current?.label || "正在思考…"}</p>}
			{failed && <p role="status">这次回复未完成。</p>}
			{m.sendFailed && <p role="alert">消息未送达。</p>}
		</article>
	);
});

function Composer({ conversationId, showLatest }: { conversationId: string; showLatest: () => void }) {
	const { t } = useTranslation();
	const person = usePerson();
	const draft = useChatDraft(person?.id, conversationId);
	const send = useSendMessage(conversationId, person?.id);
	const disabled = !person || !draft.loaded || draft.sending;
	const ready = !disabled && Boolean(draft.text.trim() || draft.files.length);
	function submit() {
		if (!ready) return;
		showLatest();
		void draft.submit((input) => send.enqueue(input), undefined, true);
	}
	return (
		<form
			className="ac-composer"
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
		>
			{draft.error && <p role="alert">{t(draft.error)}</p>}
			{draft.quote && (
				<button type="button" onClick={() => draft.setQuote()}>
					取消引用 · {draft.quote.replyTo.snippet}
				</button>
			)}
			{draft.files.map((file) => (
				<button key={file.id} type="button" onClick={() => draft.removeFile(file.id)}>
					移除附件 · {file.name}
				</button>
			))}
			<div>
				<textarea
					aria-label="发送给 Yonder Bot"
					placeholder="问问 Yonder Bot"
					rows={2}
					value={draft.text}
					disabled={disabled}
					onChange={(event) => draft.setText(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (
							event.key === "Enter" &&
							!event.shiftKey &&
							!event.nativeEvent.isComposing &&
							event.nativeEvent.keyCode !== 229
						) {
							event.preventDefault();
							submit();
						}
					}}
				/>
				<button type="submit" aria-label="发送" disabled={!ready}>
					<ArrowUp size={19} />
				</button>
			</div>
		</form>
	);
}

export function AssetChat({ conversationId, close, readOnly }: Props) {
	const dialog = useRef<HTMLDialogElement>(null);
	const history = useRef<HTMLDivElement>(null);
	const follow = useRef(true);
	const [query, setQuery] = useState("");
	const messages = useMessages(conversationId, true);
	const keyword = query.trim().toLocaleLowerCase();
	const items = useMemo(
		() =>
			messages.data?.pages
				.flatMap((p) => p.items)
				.filter(
					(m) =>
						m.conversationId === conversationId &&
						m.type === "text" &&
						!m.recalled &&
						!m.outwardDraft &&
						(m.body?.trim() ||
							m.attachments.length ||
							m.run?.status === "failed" ||
							(!readOnly &&
								(m.connectorRequestId || m.streaming || m.run?.status === "queued" || m.run?.status === "running"))) &&
						(!keyword || m.body?.toLocaleLowerCase().includes(keyword)),
				)
				.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)) ?? [],
		[messages.data, conversationId, keyword, readOnly],
	);
	const latest = items.at(-1);
	function showLatest() {
		follow.current = true;
		setQuery("");
		if (history.current) history.current.scrollTop = history.current.scrollHeight;
	}
	useLayoutEffect(() => {
		dialog.current?.showModal();
	}, []);
	useLayoutEffect(() => {
		const element = history.current;
		if (element && latest && follow.current) element.scrollTop = keyword ? 0 : element.scrollHeight;
	}, [latest, keyword]);
	return (
		<dialog className="asset-chat" aria-label="Yonder Bot 主聊" ref={dialog} onClose={close}>
			<header>
				<button type="button" onClick={close}>
					<ArrowLeft size={18} />
					返回
				</button>
				<strong>
					<BotMotion action={latest?.streaming ? "typing" : "idle"} />
					Yonder Bot
				</strong>
				{readOnly && <span>只读</span>}
			</header>
			<div className="ac-search">
				<Search size={15} />
				<input
					aria-label="搜索聊天记录"
					placeholder="搜索已加载的聊天记录"
					value={query}
					onChange={(event) => {
						follow.current = true;
						setQuery(event.currentTarget.value);
					}}
				/>
				{query && (
					<button type="button" aria-label="清空搜索" onClick={showLatest}>
						<X size={16} />
					</button>
				)}
			</div>
			<div
				className="ac-history"
				ref={history}
				onScroll={(event) => {
					const el = event.currentTarget;
					follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
				}}
			>
				{messages.isError ? (
					<button type="button" className="ac-earlier" onClick={() => void messages.refetch()}>
						读取失败，重试
					</button>
				) : messages.isPending ? (
					<p role="status">正在读取聊天记录…</p>
				) : messages.hasNextPage ? (
					<button
						type="button"
						className="ac-earlier"
						disabled={messages.isFetchingNextPage}
						onClick={() => void messages.fetchNextPage({ cancelRefetch: false })}
					>
						{messages.isFetchingNextPage ? "正在读取…" : "查看更早的消息"}
					</button>
				) : null}
				{!messages.isPending && !messages.isError && !items.length && (
					<p role="status">{keyword ? "已加载的消息中没有匹配内容。" : "暂无聊天记录"}</p>
				)}
				{items.map((message) => (
					<Entry key={message.id} message={message} readOnly={readOnly} />
				))}
			</div>
			{!readOnly && <Composer conversationId={conversationId} showLatest={showLatest} />}
		</dialog>
	);
}
