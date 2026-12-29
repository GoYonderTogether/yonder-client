import type { PersonalRecord } from "@yonder/protocol";
import { Avatar, Button, IconButton, Menu, type MenuItem, Segmented, Spinner } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { ConfirmDialog, ListFrame, PageFrame, useShellChrome } from "@yonder/ui-shell";
import {
	Bookmark,
	BookmarkCheck,
	BookmarkMinus,
	ChevronLeft,
	Ellipsis,
	Pencil,
	PenLine,
	Pin,
	PinOff,
	Trash2,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useRegisterRecordComposer } from "../../app/record-dock.tsx";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { MemoryColumn } from "../memory/memory-home.tsx";
import { RecallDetail } from "./recall-detail.tsx";
import { RecallModes, recallMode } from "./recall-modes.tsx";
import { RecallView } from "./recall-view.tsx";
import { RecordComposer } from "./record-composer.tsx";
import { RecordFeed } from "./record-feed.tsx";
import { recordPinChange } from "./record-marks.ts";
import { RecordPicker } from "./record-picker.tsx";
import { RecordSearch, type RecordSearchReturn } from "./record-search.tsx";
import { RecordLinks, RecordTags, TagHeading, useRecordTag } from "./record-tags.tsx";
import { useRecord, useRecordActions, useRecords } from "./records-api.ts";
import "./records.css";

const home = "/memory";
const recall = "/memory?view=recall&mode=timeline";
export function RecordsSidebar() {
	const { t } = useTranslation();
	const [params] = useSearchParams();
	const person = usePerson();
	const reviewing = params.get("view") === "recall" || params.get("view") === "folders";
	return (
		<ListFrame
			edgeFade
			title={
				person ? (
					<span className="record-owner">
						<Avatar size={28} src={person.avatarUrl} name={person.displayName} />
						{person.displayName}
					</span>
				) : (
					t("nav.memory")
				)
			}
		>
			{reviewing ? <RecallModes sidebar /> : <RecordLinks />}
		</ListFrame>
	);
}
function RecordMenu({
	record: r,
	onEdit,
	onDelete,
}: {
	record: PersonalRecord;
	onEdit: () => void;
	onDelete: () => void;
}) {
	const { t } = useTranslation();
	const { change } = useRecordActions();
	const notice = useAppNotice();
	const pinOnly = r.kind === "note" || !!r.schedule;
	const kept = r.saved || r.pinned;
	const pinLabel = t(r.pinned ? "records.unpin" : "records.pin");
	const bookmark = t(r.pinned ? "records.isPinned" : kept ? "recall.saved" : "records.save");
	const setMark = (patch: { saved?: boolean; pinned?: boolean }, receipt: string) => {
		change.mutate(
			{ id: r.id, ...patch },
			{
				onSuccess: () => notice({ key: r.id, text: receipt }),
				onError: () => notice({ key: r.id, text: t("records.failed"), tone: "error" }),
			},
		);
	};
	const togglePin = () =>
		setMark(
			recordPinChange(r, !r.pinned),
			t(!r.pinned ? "records.pinnedToHome" : r.schedule ? "records.unpinned" : "records.unpinnedAndKept"),
		);
	return (
		<>
			{pinOnly ? (
				<IconButton aria-label={pinLabel} title={pinLabel} disabled={change.isPending} onClick={togglePin}>
					<Pin fill={r.pinned ? "currentColor" : "none"} />
				</IconButton>
			) : kept ? (
				<Menu
					label={bookmark}
					items={[
						{
							id: "pin",
							label: r.pinned ? t("records.unpinAndKeep") : pinLabel,
							icon: r.pinned ? <PinOff /> : <Pin />,
						},
						{ id: "remove", label: t("records.removeFromHome"), icon: <BookmarkMinus /> },
					]}
					onSelect={(id) => {
						if (id === "pin") togglePin();
						if (id === "remove") setMark({ saved: false, pinned: false }, t("records.removedFromHome"));
					}}
					trigger={(props) => (
						<IconButton {...props} aria-label={bookmark} title={bookmark} disabled={change.isPending}>
							{r.pinned ? (
								<BookmarkCheck className="text-[var(--color-accent-text)]" />
							) : (
								<Bookmark fill="currentColor" className="text-[var(--color-accent-text)]" />
							)}
						</IconButton>
					)}
				/>
			) : (
				<IconButton
					aria-label={bookmark}
					title={bookmark}
					disabled={change.isPending}
					onClick={() => setMark({ saved: true }, t("records.saved"))}
				>
					<Bookmark />
				</IconButton>
			)}
			{r.kind === "note" && <NoteMenu busy={change.isPending} onEdit={onEdit} onDelete={onDelete} />}
		</>
	);
}

function NoteMenu({ onEdit, onDelete, busy = false }: { onEdit: () => void; onDelete: () => void; busy?: boolean }) {
	const { t } = useTranslation();
	const items: MenuItem[] = [
		{ id: "edit", label: t("records.edit"), icon: <Pencil /> },
		{ id: "delete", label: t("records.remove"), icon: <Trash2 />, tone: "danger" },
	];
	return (
		<Menu
			label={t("records.more")}
			items={items}
			trigger={(props) => (
				<IconButton {...props} aria-label={t("records.more")} disabled={busy}>
					<Ellipsis />
				</IconButton>
			)}
			onSelect={(id) => {
				if (id === "edit") onEdit();
				if (id === "delete") onDelete();
			}}
		/>
	);
}
type OverlayState =
	| { kind: "edit"; record: PersonalRecord }
	| { kind: "new"; files?: File[]; place?: boolean }
	| { kind: "pick" }
	| { kind: "delete"; record: PersonalRecord };

export function RecordsPage() {
	const { t } = useTranslation();
	const { mode, listVisible } = useShellChrome();
	const owner = usePerson()?.id;
	const tag = useRecordTag();
	const navigate = useNavigate();
	const location = useLocation();
	const [params] = useSearchParams();
	const id = params.get("record");
	const reviewing = params.get("view") === "recall";
	const folders = params.get("view") === "folders";
	const [sheet, setSheet] = useState<OverlayState>();
	const resume = useRef<RecordSearchReturn | null>(null);
	const query = useRecord(id);
	const page = useRecords({ view: "home", limit: 40, ...(tag && { tag }) }, !reviewing && !folders);
	const { remove } = useRecordActions();
	const frame = useRef<HTMLElement>(null);
	const offsets = useRef(new Map<string, number>());
	const section =
		id ?? (reviewing ? `recall-${recallMode(params)}` : folders ? "folders" : tag ? `tag:${tag}` : "home");
	useLayoutEffect(() => {
		const scroll = frame.current?.closest<HTMLElement>("[data-frame-scroll]");
		if (!scroll) return;
		const positions = offsets.current;
		const remember = () => {
			positions.set(section, scroll.scrollTop);
		};
		if (positions.size) scroll.scrollTop = positions.get(section) ?? 0;
		remember();
		scroll.addEventListener("scroll", remember, { passive: true });
		return () => scroll.removeEventListener("scroll", remember);
	}, [section]);
	const onOpen = (r: PersonalRecord, search?: string) => {
		if (id === r.id) return;
		const next = new URLSearchParams(params);
		next.set("record", r.id);
		navigate(
			{ pathname: home, search: next.toString() },
			{
				replace: Boolean(window.history.state?.attachmentPreview),
				state: {
					recordParent: true,
					...(tag && { recordTag: location.state.recordTag }),
					...(reviewing && location.state?.recallTag && { recallTag: location.state.recallTag }),
					...(r.meetingId && search && { recallSearch: search }),
				},
			},
		);
	};
	const back = () => {
		if (id && location.state?.recordParent) {
			navigate(-1);
			return;
		}
		if (id) {
			const previous = new URLSearchParams(params);
			previous.delete("record");
			navigate({ pathname: home, search: previous.toString() }, { replace: true });
			return;
		}
		navigate(folders ? "/memory?view=recall&mode=files" : home, { replace: true });
	};
	const onAdd = (files?: File[]) => setSheet({ kind: "new", ...(files && { files }) });
	const docked = useRegisterRecordComposer(
		!id && !folders && (reviewing || page.records.length > 0 || page.isError) ? onAdd : undefined,
	);
	const pick = () => setSheet({ kind: "pick" });
	const onClose = () => setSheet(undefined);
	const title =
		id || folders ? (
			<span>{t(id ? "records.detail" : "memory.files")}</span>
		) : (
			<Segmented
				aria-label={t("nav.memory")}
				size="page"
				className="record-tabs"
				value={reviewing ? "recall" : "home"}
				options={[
					{ value: "home", label: t("nav.memory") },
					{ value: "recall", label: t("records.recall") },
				]}
				onChange={(value) => {
					resume.current = null;
					navigate(value === "recall" ? recall : home, { replace: true });
				}}
			/>
		);
	const leading =
		id || folders ? (
			<IconButton aria-label={t("app.back")} onClick={back}>
				<ChevronLeft />
			</IconButton>
		) : !docked && (reviewing || page.records.length > 0 || page.isError) ? (
			<IconButton aria-label={t("records.add")} title={t("records.add")} onClick={() => onAdd()}>
				<PenLine />
			</IconButton>
		) : null;
	const selected = query.isError ? undefined : query.data;
	const action = id ? (
		selected ? (
			<RecordMenu
				record={selected}
				onDelete={() => setSheet({ kind: "delete", record: selected })}
				onEdit={() => setSheet({ kind: "edit", record: selected })}
			/>
		) : null
	) : folders ? null : (
		<RecordSearch resume={resume} onOpen={onOpen} />
	);
	const Frame = mode === "wide" ? PageFrame : ListFrame;
	return (
		<Frame edgeFade title={title} leading={leading} action={action}>
			<section
				className="records"
				aria-label={t("nav.memory")}
				ref={frame}
				onDragOver={(e) => {
					if (e.dataTransfer.types.includes("Files")) e.preventDefault();
				}}
				onDrop={(e) => {
					if (!e.dataTransfer.files.length || sheet) return;
					e.preventDefault();
					e.stopPropagation();
					setSheet({ kind: "new", files: Array.from(e.dataTransfer.files) });
				}}
			>
				<div hidden={!!id}>
					{reviewing ? (
						<RecallView
							key={recallMode(params)}
							onPickPlan={pick}
							onOpen={onOpen}
							onAddPlace={() => setSheet({ kind: "new", place: true })}
						/>
					) : folders ? (
						<MemoryColumn compact view={{ kind: "home" }} />
					) : (
						<>
							{!listVisible && <RecordTags compact />}
							{listVisible && tag && (
								<TagHeading
									tag={tag}
									count={page.isPending || page.isError ? undefined : page.records.length}
									more={!!page.hasNextPage}
								/>
							)}
							<RecordFeed
								menu={(record) => (
									<NoteMenu
										onEdit={() => setSheet({ kind: "edit", record })}
										onDelete={() => setSheet({ kind: "delete", record })}
									/>
								)}
								pinsInSidebar={!!listVisible && !tag}
								page={page}
								onOpen={onOpen}
								onAdd={onAdd}
							/>
						</>
					)}
				</div>
				{id &&
					(selected ? (
						<RecallDetail
							recordOwner={!reviewing && !folders ? owner : undefined}
							key={id}
							record={selected}
							onOpen={onOpen}
							search={typeof location.state?.recallSearch === "string" ? location.state.recallSearch : undefined}
						/>
					) : (
						<div className="record-status">
							{query.isError ? (
								<>
									{t("recall.missing")}
									<Button onClick={() => void query.refetch()}>{t("app.retry")}</Button>
								</>
							) : (
								<Spinner />
							)}
						</div>
					))}
				{(sheet?.kind === "new" || sheet?.kind === "edit") && (
					<RecordComposer
						record={sheet.kind === "edit" ? sheet.record : undefined}
						initialTag={tag}
						startWithPlace={sheet.kind === "new" && !!sheet.place}
						files={sheet.kind === "new" ? sheet.files : undefined}
						onClose={onClose}
						onSaved={(tags) => {
							onClose();
							if (sheet.kind !== "new") return;
							const keepTag = tag && tags.includes(tag);
							offsets.current.set(keepTag ? section : "home", 0);
							const scroll = frame.current?.closest<HTMLElement>("[data-frame-scroll]");
							if (scroll) scroll.scrollTop = 0;
							if (!keepTag && section !== "home") navigate(home);
						}}
					/>
				)}
				{sheet?.kind === "pick" && <RecordPicker onClose={onClose} />}
				{sheet?.kind === "delete" && (
					<ConfirmDialog
						open
						title={t("records.remove")}
						body={t("records.removeBody")}
						confirmLabel={t("records.remove")}
						cancelLabel={t("app.cancel")}
						closeLabel={t("app.close")}
						backLabel={t("app.back")}
						busy={remove.isPending}
						error={remove.isError ? t("records.failed") : null}
						onCancel={onClose}
						onConfirm={() =>
							remove.mutate(sheet.record.id, {
								onSuccess: () => {
									onClose();
									if (id) back();
								},
							})
						}
					/>
				)}
			</section>
		</Frame>
	);
}
