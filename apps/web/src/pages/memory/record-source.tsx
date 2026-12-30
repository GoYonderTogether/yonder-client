import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { sourceFaviconUrl } from "@yonder/chat-model";
import { BRANDS, type CustomRecordContext, type CustomRecordView } from "@yonder/protocol";
import { Avatar, BrandIcon, Button } from "@yonder/ui-components";
import { keys, useApi, usePerson } from "@yonder/ui-data";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useObjectUrl } from "../../lib/use-object-url.ts";
import { useMediaBlob } from "../../preview/use-media-blob.ts";
import { ChatDrawer } from "./timeline/timeline-drawer.tsx";
import "../source-tag.css";

/** Only server-owned attachments can be requested. A missing asset leaves the initial visible. */
function RecordImage({ id, name }: { id: string; name?: string }) {
	const api = useApi();
	const { blob, load } = useMediaBlob(
		useMemo(
			() =>
				/^att_[0-9A-HJKMNP-TV-Z]{26}$/u.test(id)
					? {
							resource: { attachmentId: id },
							variant: "thumb",
							kind: "image",
							// Private assets must recheck access on remount, without a disk cache or signed URL.
							persistent: false,
							sign: async () => ({ url: null }),
							local: () => api.attachmentContent(id),
						}
					: undefined,
			[api, id],
		),
	);
	useEffect(() => {
		void load();
	}, [load]);
	const url = useObjectUrl(blob);
	if (name) return <Avatar name={name} src={url} size={24} />;
	return url ? (
		<img src={url} alt="" className="size-10 shrink-0 rounded-[var(--radius-control-sm)] object-cover" />
	) : null;
}

function identity(person: CustomRecordContext["sender"]) {
	if (!person) return null;
	return person.avatar ? (
		<RecordImage id={person.avatar} name={person.name} />
	) : (
		<Avatar name={person.name} size={24} />
	);
}

function LinkPreview({ link, open }: { link: NonNullable<CustomRecordContext["link"]>; open?: boolean }) {
	const { t, i18n } = useTranslation();
	// Reuse the web source host policy, but never fetch a favicon or external preview.
	const href =
		link.url.startsWith("https://") && sourceFaviconUrl(link.url) && URL.canParse(link.url) ? link.url : null;
	const details = [
		href ? new URL(href).hostname : null,
		link.views != null ? t("memory.recordViews", { formatted: link.views.toLocaleString(i18n.language) }) : null,
	];
	const preview = (
		<span className="flex min-w-0 items-center gap-2 rounded-[var(--radius-control-sm)] bg-[var(--color-bg-surface)] p-2 text-start">
			{link.image ? <RecordImage id={link.image} /> : null}
			<span className="min-w-0">
				<span className="line-clamp-2 text-caption font-medium">{link.title}</span>
				<span className="block truncate text-micro text-[var(--color-text-secondary)]">
					{details.filter(Boolean).join(" · ")}
				</span>
			</span>
		</span>
	);
	return open && href ? (
		<a href={href} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer">
			{preview}
		</a>
	) : (
		preview
	);
}

function useLabels() {
	const { t, i18n } = useTranslation();
	return (record: CustomRecordView) => {
		const {
			context: { sender, thread, preset, role },
		} = record;
		const brand =
			BRANDS.find((b) => b.id === record.brand)?.name[i18n.language.startsWith("zh") ? "zh" : "en"] ?? record.brand;
		const who =
			record.direction === "outgoing"
				? t("members.group.you")
				: sender?.name || (role ? t(`memory.recordRole_${role}`) : "");
		const place =
			preset === "feed"
				? record.brand === "wechat"
					? t("memory.sourceMoments")
					: t("memory.recordFeed")
				: preset === "group"
					? [t("memory.recordGroup"), thread?.name].join(" · ")
					: thread?.name;
		const label = [...new Set([place, who].filter(Boolean))].join(" · ") || record.title || brand;
		return { brand, who, label };
	};
}

export function RecordTag({ record }: { record: CustomRecordView }) {
	const { brand, label } = useLabels()(record);
	const { sender, thread, link } = record.context;
	return (
		<RecordButton eventId={record.eventId} className="inline-flex max-w-full flex-col items-start gap-1 text-start">
			<span className="source-tag" data-source-tag={record.brand} title={label}>
				<BrandIcon name={record.brand} size={16} title={brand} />
				{identity(sender ?? thread)}
				<span className="truncate">{label}</span>
			</span>
			{link ? <LinkPreview link={link} /> : null}
		</RecordButton>
	);
}

export function RecordButton({
	eventId,
	children,
	className,
}: {
	eventId: string;
	children: ReactNode;
	className: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				data-message-reference=""
				className={className}
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
			>
				{children}
			</button>
			{open ? <RecordDrawer key={eventId} eventId={eventId} onClose={() => setOpen(false)} /> : null}
		</>
	);
}

type Scope = { threadId: string; source: string; latest?: true } | { senderId: string };

function RecordParticipants({ record, onOpen }: { record: CustomRecordView; onOpen: (scope: Scope) => void }) {
	const { t } = useTranslation();
	const { thread, sender } = record.context;
	const sameLabel = !!thread && thread.name === sender?.name;
	return (
		<>
			{thread ? (
				<Button variant="link" onClick={() => onOpen({ threadId: thread.id, source: record.source })}>
					{identity(thread)}
					<span className="truncate">{thread.name}</span>
				</Button>
			) : null}
			{sender ? (
				<Button variant="link" onClick={() => onOpen({ senderId: sender.id })}>
					{!sameLabel && identity(sender)}
					<span className="truncate">{sameLabel ? t("memory.recordBySender") : sender.name}</span>
				</Button>
			) : null}
		</>
	);
}

// Fetch the original only when opening it. A withdrawn source must not fall back
// to the preview, even if the timeline was already open when access changed.
export function ConnectorMessage({ eventId, source, threadId }: { eventId: string; source: string; threadId: string }) {
	const api = useApi();
	const owner = usePerson()?.id;
	const { t } = useTranslation();
	const labels = useLabels();
	const [scope, setScope] = useState<Scope>();
	const query = useQuery({
		queryKey: keys.memory.original(owner, eventId),
		enabled: !!owner,
		gcTime: 0,
		retry: false,
		queryFn: ({ signal }) => api.memoryRecord(eventId, signal),
	});
	const record = query.data?.record;
	if (
		!owner ||
		query.isError ||
		!record ||
		record.eventId !== eventId ||
		record.source !== source ||
		record.context.thread?.id !== threadId
	)
		return <span role="status">{t(query.isFetching ? "app.loading" : "memory.recordMissing")}</span>;
	const { brand, who } = labels(record);
	const title = record.title.trim();
	const distinct = title && ![record.context.thread.name, record.context.sender?.name, record.text].includes(title);
	return (
		<>
			{distinct ? <h1>{title}</h1> : null}
			<div className="flex max-w-full flex-wrap items-center gap-2">
				<RecordButton
					eventId={eventId}
					className="inline-flex min-w-0 max-w-full items-center gap-1 text-caption text-[var(--color-accent-text)]"
				>
					<BrandIcon name={record.brand} size={16} title={brand} />
					<span className="truncate">
						{brand} · {t("memory.recordOpen")}
					</span>
				</RecordButton>
				<RecordParticipants record={record} onOpen={setScope} />
				{who && (!record.context.sender || record.direction === "outgoing") ? <span>{who}</span> : null}
			</div>
			<p>{record.text}</p>
			{record.context.link ? <LinkPreview link={record.context.link} open /> : null}
			{scope ? <RecordDrawer eventId={eventId} initialScope={scope} onClose={() => setScope(undefined)} /> : null}
		</>
	);
}

function RecordDrawer({
	eventId,
	initialScope,
	onClose,
}: {
	eventId: string;
	initialScope?: Scope;
	onClose: () => void;
}) {
	const api = useApi();
	const owner = usePerson()?.id;
	const { t, i18n } = useTranslation();
	const labels = useLabels();
	const [scope, setScope] = useState<Scope | undefined>(initialScope);
	const [selected, setSelected] = useState(eventId);
	const thread = scope && "threadId" in scope ? scope : undefined;
	const query = useInfiniteQuery({
		queryKey: keys.memory.evidence(owner, selected, scope),
		initialPageParam: undefined as string | undefined,
		enabled: !!owner,
		gcTime: 0,
		retry: false,
		refetchOnMount: "always",
		queryFn: async ({ signal, pageParam }) => {
			if (thread) {
				// The cursor is exclusive. Recheck the exact quote independently of the preview
				// and prepend it only on the first page opened from that point in the chat.
				const here = !thread.latest && !pageParam;
				const before = here ? selected : pageParam;
				const [page, quote] = await Promise.all([
					api.memoryRecords({ threadId: thread.threadId, ...(before && { before }) }, signal),
					here ? api.memoryRecord(selected, signal) : undefined,
				]);
				const records = quote ? [quote.record, ...page.records] : page.records;
				if (
					(here && quote?.record.eventId !== selected) ||
					records.some((r) => r.source !== thread.source || r.context.thread?.id !== thread.threadId)
				)
					throw new Error("unavailable_record");
				return { ...page, records };
			}
			if (scope && "senderId" in scope)
				return api.memoryRecords({ ...scope, ...(pageParam ? { before: pageParam } : {}) }, signal);
			const { record } = await api.memoryRecord(selected, signal);
			if (record.eventId !== selected) throw new Error("unavailable_record");
			return { records: [record], nextBefore: undefined };
		},
		getNextPageParam: (last, _, _cursor, cursors) => (cursors.includes(last.nextBefore) ? undefined : last.nextBefore),
	});
	const records: CustomRecordView[] = [];
	const seen = new Set<string>();
	if (owner && !query.isError && query.isFetchedAfterMount) {
		for (const page of query.data?.pages ?? []) {
			for (const record of page.records) {
				if (seen.has(record.eventId)) continue;
				seen.add(record.eventId);
				records.push(record);
			}
		}
	}
	const first = records[0];
	const stamp = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
	const footer = (
		<div className="flex max-w-full flex-wrap items-center gap-2">
			{scope || selected !== eventId ? (
				<Button
					variant="link"
					onClick={() => {
						setSelected(eventId);
						setScope(undefined);
					}}
				>
					{thread ? t("memory.recordBack") : t("memory.previewQuote", { source: t("memory.sources") })}
				</Button>
			) : null}
			{!scope && first ? <RecordParticipants record={first} onOpen={setScope} /> : null}
			{thread && first && !thread.latest ? (
				<Button variant="link" onClick={() => setScope({ ...thread, latest: true })}>
					{t("memory.recordLatest")}
				</Button>
			) : null}
			{query.hasNextPage && !query.isError ? (
				<Button variant="link" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
					{thread ? t("memory.recordEarlier") : t("app.more")}
				</Button>
			) : null}
			{!first ? <span role="status">{t(query.isFetching ? "app.loading" : "memory.recordMissing")}</span> : null}
		</div>
	);
	return (
		<ChatDrawer
			title={first ? labels(first).label : t("memory.sources")}
			onClose={onClose}
			footer={footer}
			anchor={thread?.latest ? "" : selected}
			icon={first ? <BrandIcon name={first.brand} size={16} title={labels(first).brand} /> : null}
			lines={records.map((r) => ({
				id: r.eventId,
				who: labels(r).who || labels(r).brand,
				self: r.direction === "outgoing",
				avatar: identity(r.context.sender),
				at: stamp.format(new Date(r.occurredAt)),
				text: (
					<>
						<span className="whitespace-pre-wrap">{r.text}</span>
						{r.context.link ? <LinkPreview link={r.context.link} open /> : null}
					</>
				),
				action:
					scope && (!thread || thread.latest || r.eventId !== selected) ? (
						<Button
							className="tl-line-original"
							variant="link"
							onClick={() => {
								setSelected(r.eventId);
								setScope(undefined);
							}}
						>
							{t("memory.recordOpen")}
						</Button>
					) : null,
			}))}
		/>
	);
}
