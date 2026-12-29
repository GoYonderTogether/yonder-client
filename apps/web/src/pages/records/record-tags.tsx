import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Hash, Layers, Pin, Plus, Star, Tags, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { recordTitle } from "./record-preview.ts";
import { useRecords } from "./records-api.ts";
import "./record-tags.css";

const changed = "yonder:record-tags";
function subscribe(update: () => void) {
	window.addEventListener("storage", update);
	window.addEventListener(changed, update);
	return () => {
		window.removeEventListener("storage", update);
		window.removeEventListener(changed, update);
	};
}

function useFavorites() {
	const person = usePerson();
	const key = person && `yonder.record-tags:${person.id}`;
	const raw = useSyncExternalStore(subscribe, () => {
		try {
			return key ? localStorage.getItem(key) : null;
		} catch {
			return null;
		}
	});
	let favorites: string[] = [];
	try {
		const values: unknown = raw && JSON.parse(raw);
		if (Array.isArray(values))
			favorites = values.filter((v) => typeof v === "string" && v.length > 0 && v.length <= 80);
	} catch {
		// A damaged preference must not prevent opening records.
	}
	function toggle(tag: string) {
		if (!key) return false;
		const next = favorites.includes(tag) ? favorites.filter((v) => v !== tag) : [...favorites, tag];
		try {
			localStorage.setItem(key, JSON.stringify(next));
			window.dispatchEvent(new Event(changed));
			return true;
		} catch {
			return false;
		}
	}
	return { favorites, toggle, owner: person?.id };
}

export function useRecordTag() {
	const { state } = useLocation();
	const owner = usePerson()?.id;
	const [params] = useSearchParams();
	return owner && !params.has("view") && state?.recordTag?.owner === owner && typeof state.recordTag.name === "string"
		? state.recordTag.name
		: "";
}

export function RecordLinks() {
	const { t } = useTranslation();
	const [params] = useSearchParams();
	const tag = useRecordTag();
	const id = params.get("record");
	const { records } = useRecords({ view: "home", limit: 40 });
	const pinned = records.filter((r) => r.pinned);
	return (
		<nav className="record-nav" aria-label={t("nav.memory")}>
			<Link to="/memory" aria-current={!id && !tag ? "page" : undefined}>
				<Layers aria-hidden />
				{t("records.all")}
			</Link>
			{pinned.length > 0 && (
				<section>
					<h2>{t("records.pinned")}</h2>
					{pinned.map((r) => (
						<Link
							key={r.id}
							to={`/memory?record=${encodeURIComponent(r.id)}`}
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
	const { favorites, owner } = useFavorites();
	const [picker, setPicker] = useState<"add" | "all">();
	const tag = useRecordTag();
	const [params] = useSearchParams();
	// Keep a one-off selection visible without adding it to the user's favorites.
	const names = compact && tag && !favorites.includes(tag) ? [tag, ...favorites] : favorites;
	const strip = useRef<HTMLDivElement>(null);
	const selectedIndex = compact ? names.indexOf(tag) : -1;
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
	const links = names.map((name) => (
		<Link
			key={name}
			to="/memory"
			state={{ recordTag: { owner, name } }}
			aria-current={!params.has("record") && tag === name ? "page" : undefined}
		>
			{!compact && <Hash size={17} aria-hidden />}
			<span>{name}</span>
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
						{t("records.favorites")}
						<IconButton aria-label={t("records.addTag")} onClick={() => setPicker("add")}>
							<Plus />
						</IconButton>
					</h2>
					{links}
					<button type="button" className="record-all-tags" onClick={() => setPicker("all")}>
						<Tags size={18} aria-hidden />
						{t("records.allTags")}
					</button>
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
	const { favorites, toggle, owner } = useFavorites();
	const [text, setText] = useState("");
	const [failed, setFailed] = useState(false);
	const page = useRecords({ view: "home", mode: "topics", limit: 500 });
	const filter = text.trim().replace(/^#+/, "");
	const tags = [...new Set([...favorites, ...page.records.flatMap((r) => r.tags)])].filter((tag) =>
		tag.toLowerCase().includes(filter.toLowerCase()),
	);
	const create = filter && !/[\s,#，]/.test(filter) && !tags.includes(filter);
	function select(name: string) {
		close();
		navigate("/memory", { state: { recordTag: { owner, name } } });
	}
	function pin(name: string, open = false) {
		const ok = toggle(name);
		setFailed(!ok);
		if (ok && open) select(name);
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
				{failed && <p role="alert">{t("records.failed")}</p>}
				{create && (
					<button type="button" onClick={() => pin(filter, true)}>
						<Plus size={17} />
						{t("records.createTag", { tag: filter })}
					</button>
				)}
				{tags.map((name) => {
					const starred = favorites.includes(name);
					return (
						<div key={name}>
							<button type="button" onClick={() => (add && !starred ? pin(name, true) : select(name))}>
								<Hash size={17} aria-hidden />
								<span>{name}</span>
							</button>
							<IconButton
								aria-label={t(starred ? "records.unstarTag" : "records.starTag", { tag: name })}
								onClick={() => pin(name)}
							>
								<Star fill={starred ? "currentColor" : "none"} />
							</IconButton>
						</div>
					);
				})}
				{page.isPending ? (
					<Spinner />
				) : page.isError || page.hasNextPage ? (
					<Button
						disabled={page.isFetching}
						onClick={() => (page.hasNextPage ? void page.fetchNextPage() : void page.refetch())}
					>
						{t(page.isError ? "app.retry" : "records.moreTags")}
					</Button>
				) : (
					!tags.length && !create && <p>{t(filter ? "recall.noMatches" : "records.noTags")}</p>
				)}
			</div>
		</Overlay>
	);
}

export function TagHeading({ tag, count, more }: { tag: string; count: number | undefined; more: boolean }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	return (
		<div className="record-tag-heading">
			<Hash size={20} aria-hidden />
			<h2>{tag}</h2>
			{count !== undefined && <small>{t(more ? "records.loadedCount" : "records.tagCount", { count })}</small>}
			<IconButton aria-label={t("records.all")} onClick={() => navigate("/memory", { replace: true })}>
				<X />
			</IconButton>
		</div>
	);
}
