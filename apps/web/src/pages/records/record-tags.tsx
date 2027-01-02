import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Hash, Layers, Pin, PinOff, Plus, Tags, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { recordTaskLink } from "./recall-model.ts";
import { recordTitle } from "./record-preview.ts";
import { useRecords, useRecordTags } from "./records-api.ts";
import "./record-tags.css";

export function useRecordTag() {
	const { state } = useLocation();
	const owner = usePerson()?.id;
	const [params] = useSearchParams();
	return owner && !params.has("view") && state?.recordTag?.owner === owner && typeof state.recordTag.name === "string"
		? state.recordTag.name
		: "";
}

export function AllRecordsLink() {
	const { t } = useTranslation();
	const [params] = useSearchParams();
	const tag = useRecordTag();
	const id = params.get("record");
	return (
		<div className="record-nav record-home">
			<Link to="/memory" aria-current={!id && !tag ? "page" : undefined}>
				<Layers aria-hidden />
				<span className="truncate">{t("records.all")}</span>
			</Link>
		</div>
	);
}

export function RecordLinks() {
	const { t } = useTranslation();
	const location = useLocation();
	const navigate = useNavigate();
	const [params] = useSearchParams();
	const id = params.get("record");
	const { records } = useRecords({ view: "home", limit: 40 });
	const pinned = records.filter((r) => r.pinned);
	return (
		<nav className="record-nav" aria-label={t("nav.memory")}>
			{pinned.length > 0 && (
				<section>
					<h2>{t("records.pinned")}</h2>
					{pinned.map((r) => (
						<Link
							key={r.id}
							to={`/memory?record=${encodeURIComponent(r.id)}`}
							onClick={(event) => {
								if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
								const task = recordTaskLink(r, location);
								if (!task) return;
								event.preventDefault();
								navigate(task.to, { state: task.state });
							}}
							aria-current={id === r.id ? "page" : undefined}
						>
							<Pin aria-hidden />
							<span>{recordTitle(r, t)}</span>
						</Link>
					))}
				</section>
			)}
			<RecordTags />
		</nav>
	);
}

export function RecordTags({ compact = false }: { compact?: boolean }) {
	const { t } = useTranslation();
	const owner = usePerson()?.id;
	const { tags } = useRecordTags();
	const [picker, setPicker] = useState<"add" | "all">();
	const tag = useRecordTag();
	const [params] = useSearchParams();
	const active = tags.find((item) => item.name === tag);
	const visible = compact ? tags : tags.slice(0, 10);
	const names =
		tag && (!active || !visible.includes(active))
			? [active ?? { name: tag, pinned: false, count: undefined }, ...visible]
			: visible;
	const strip = useRef<HTMLDivElement>(null);
	const selectedIndex = compact ? names.findIndex((item) => item.name === tag) : -1;
	useLayoutEffect(() => {
		const row = strip.current;
		if (!row) return;
		const selected = row.children.item(selectedIndex);
		if (!tag || !selected) {
			row.scrollLeft = 0;
			return;
		}
		// Only move the horizontal strip. The feed restores its own vertical offset.
		const reveal = () => {
			const bounds = row.getBoundingClientRect();
			const item = selected.getBoundingClientRect();
			if (item.left < bounds.left) row.scrollLeft += item.left - bounds.left;
			else if (item.right > bounds.right) row.scrollLeft += item.right - bounds.right;
		};
		reveal();
		const observer = new ResizeObserver(reveal);
		observer.observe(row);
		return () => observer.disconnect();
	}, [tag, selectedIndex]);
	const currentTag = params.has("record") ? undefined : tag;
	const links = names.map(({ name, pinned, count }) => (
		<Link
			key={name}
			to="/memory"
			state={!compact && currentTag === name ? null : { recordTag: { owner, name } }}
			aria-current={currentTag === name ? "page" : undefined}
		>
			{!compact && <Hash size={17} aria-hidden />}
			<span>{name}</span>
			{!compact && (
				<>
					{pinned && <Pin size={14} aria-hidden />}
					<small aria-hidden>{count}</small>
				</>
			)}
		</Link>
	));
	return (
		<section className={compact ? "record-quick-tags" : "record-sidebar-tags"}>
			{compact ? (
				<>
					<Link to="/memory" aria-current={!tag ? "page" : undefined}>
						<span>{t("records.searchTypes.all")}</span>
					</Link>
					<div ref={strip} className="record-tag-strip">
						{links}
					</div>
					<IconButton aria-label={t("records.allTags")} title={t("records.allTags")} onClick={() => setPicker("all")}>
						<Tags />
					</IconButton>
				</>
			) : (
				<>
					<h2>
						{t("records.tag")}
						<IconButton aria-label={t("records.addTag")} onClick={() => setPicker("add")}>
							<Plus />
						</IconButton>
					</h2>
					{links}
					{tags.length > 10 && (
						<button type="button" className="record-all-tags" onClick={() => setPicker("all")}>
							<Tags size={18} aria-hidden />
							{t("records.moreTags")}
						</button>
					)}
				</>
			)}
			{picker && <TagPicker add={picker === "add"} close={() => setPicker(undefined)} />}
		</section>
	);
}

function TagPicker({ add, close }: { add: boolean; close: () => void }) {
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const navigate = useNavigate();
	const owner = usePerson()?.id;
	const current = useRecordTag();
	const page = useRecordTags();
	const change = page.changeTag;
	const [text, setText] = useState("");
	const filter = text.trim().replace(/^#+/, "");
	const tags = page.tags.filter(({ name }) => name.toLowerCase().includes(filter.toLowerCase()));
	const create = filter && !/[\s,#，]/.test(filter) && !tags.some(({ name }) => name === filter);
	function select(name: string) {
		close();
		navigate("/memory", { state: { recordTag: { owner, name } } });
	}
	return (
		<Overlay
			open
			mode={mode}
			mobilePresentation="sheet"
			title={t(add ? "records.addTag" : "records.allTags")}
			onClose={close}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
		>
			<div className="record-tag-picker">
				<input
					type="search"
					maxLength={80}
					placeholder={t("records.searchTags")}
					aria-label={t("records.searchTags")}
					value={text}
					onChange={(e) => setText(e.target.value)}
				/>
				{change.isError && <p role="alert">{t("records.failed")}</p>}
				{create && (
					<button
						type="button"
						disabled={change.isPending}
						onClick={() => change.mutate({ name: filter, action: "create" }, { onSuccess: () => select(filter) })}
					>
						<Plus size={17} />
						{t("records.createTag", { tag: filter })}
					</button>
				)}
				{tags.map(({ name, count, pinned }) => (
					<div key={name}>
						<button type="button" onClick={() => select(name)}>
							<Hash size={17} aria-hidden />
							<span>{name}</span>
							<small aria-hidden>{count}</small>
						</button>
						<IconButton
							disabled={change.isPending}
							aria-label={t(pinned ? "records.unpinTag" : "records.pinTag", { tag: name })}
							onClick={() => change.mutate({ name, action: pinned ? "unpin" : "pin" })}
						>
							{pinned ? <PinOff /> : <Pin />}
						</IconButton>
						{count === 0 && (
							<IconButton
								disabled={change.isPending}
								aria-label={t("records.forgetTag", { tag: name })}
								onClick={() =>
									change.mutate(
										{ name, action: "forget" },
										{
											onSuccess: () => {
												if (current === name) {
													close();
													navigate("/memory", { replace: true });
												}
											},
										},
									)
								}
							>
								<X />
							</IconButton>
						)}
					</div>
				))}
				{page.isPending ? (
					<Spinner />
				) : page.isError ? (
					<Button disabled={page.isFetching} onClick={() => void page.refetch()}>
						{t("app.retry")}
					</Button>
				) : (
					!tags.length && !create && <p>{t(filter ? "recall.noMatches" : "records.noTags")}</p>
				)}
			</div>
		</Overlay>
	);
}
