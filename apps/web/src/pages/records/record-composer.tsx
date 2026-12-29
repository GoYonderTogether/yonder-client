import type { Attachment, CreatePersonalRecordRequest, PersonalRecord } from "@yonder/protocol";
import { Avatar, IconButton, Spinner, Switch } from "@yonder/ui-components";
import { useApi, usePerson } from "@yonder/ui-data";
import { ConfirmDialog, Overlay, useShellChrome } from "@yonder/ui-shell";
import { AudioLines, File, Hash, ImagePlus, LockKeyhole, MapPin, Paperclip, Pin, RotateCcw, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { usePreviewHistory } from "../../preview/use-preview-history.ts";
import { editableNote, recordLinks } from "./record-links.ts";
import { recordPinChange } from "./record-marks.ts";
import { RecordPlacePicker } from "./record-place-picker.tsx";
import { useRecordVoice } from "./record-voice.tsx";
import { useRecordActions, useRecordTags } from "./records-api.ts";

type Upload = { id: string; file?: File; attachment?: Attachment; voice?: boolean };
const toUpload = (file: File): Upload => ({ id: crypto.randomUUID(), file });

function Preview({ upload, onRemove, onRetake }: { upload: Upload; onRemove: () => void; onRetake: () => void }) {
	const { t } = useTranslation();
	const [src, setSrc] = useState("");
	const { file, attachment } = upload;
	const name = file?.name ?? attachment?.name ?? "";
	useEffect(() => {
		if (!file || !/^(image|audio)\//.test(file.type)) return;
		const src = URL.createObjectURL(file);
		setSrc(src);
		return () => URL.revokeObjectURL(src);
	}, [file]);
	return (
		<div className="record-preview">
			{src && file?.type.startsWith("audio/") ? (
				// biome-ignore lint/a11y/useMediaCaption: This local draft is never transcribed.
				<audio controls preload="metadata" aria-label={t("records.listen")} src={src}></audio>
			) : src ? (
				<img alt={name} src={src} />
			) : (
				<>
					<File size={18} aria-hidden />
					<span>{name}</span>
				</>
			)}
			{upload.voice && (
				<IconButton aria-label={t("records.retake")} onClick={onRetake}>
					<RotateCcw />
				</IconButton>
			)}
			<IconButton
				aria-label={upload.voice ? t("records.removeVoice") : t("records.removeFile", { name })}
				onClick={onRemove}
			>
				<X />
			</IconButton>
		</div>
	);
}

export function RecordComposer({
	record,
	files,
	startWithPlace,
	initialTag = "",
	onClose,
	onSaved,
}: {
	record?: PersonalRecord | undefined;
	files?: File[] | undefined;
	startWithPlace: boolean;
	onClose: () => void;
	initialTag?: string;
	onSaved: (tags: string[]) => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const api = useApi();
	const { change, create } = useRecordActions();
	const notice = useAppNotice();
	const pinnedId = useId();
	const draft = useRef<HTMLFieldSetElement>(null);
	const photo = useRef<HTMLInputElement>(null);
	const attachment = useRef<HTMLInputElement>(null);
	const [nonce] = useState(() => crypto.randomUUID());
	const initialText = editableNote(record);
	const [text, setText] = useState(initialText);
	const [uploads, setUploads] = useState<Upload[]>(
		() => record?.attachments.map((a) => ({ id: a.id, attachment: a })) ?? files?.map(toUpload) ?? [],
	);
	const [place, setPlace] = useState(record?.place ?? "");
	const [location, setLocation] = useState(record?.location);
	const [pickerOpen, setPickerOpen] = useState(false);
	const initialTags = record?.tags ?? (initialTag ? [initialTag] : []);
	const [tags, setTags] = useState(initialTags);
	const [tagText, setTagText] = useState("");
	const [showTags, setShowTags] = useState(false);
	const [pinned, setPinned] = useState(!!record?.pinned);
	const [failed, setFailed] = useState("");
	const [saving, setSaving] = useState(false);
	const [discard, setDiscard] = useState(false);
	const sending = useRef(false);
	const voice = useRecordVoice((file, replaceId) => {
		const next = { ...toUpload(file), voice: true };
		setUploads((prev) => (replaceId ? prev.map((u) => (u.id === replaceId ? next : u)) : [...prev, next]));
	}, setFailed);
	const startVoice = (replaceId?: string) => {
		if (!replaceId && uploads.length >= 20) return setFailed(t("records.fileLimit"));
		for (const audio of draft.current?.querySelectorAll("audio") ?? []) if (!audio.paused) audio.pause();
		voice.start(replaceId);
	};
	const ready = !voice.active && !!(text.trim() || uploads.length || place.trim() || location);
	const dirty =
		voice.active ||
		text !== initialText ||
		place !== (record?.place ?? "") ||
		location !== record?.location ||
		tagText.trim() !== "" ||
		JSON.stringify(tags) !== JSON.stringify(initialTags) ||
		pinned !== !!record?.pinned ||
		uploads.length !== (record?.attachments.length ?? 0) ||
		uploads.some((u) => u.file);
	const close = () => {
		if (!saving) {
			if (dirty) {
				voice.finishBeforeClose();
				setDiscard(true);
			} else onClose();
		}
	};
	const preview = useRef<string>("");
	const saved = useRef<string[] | null>(null);
	usePreviewHistory(() => {
		if (saved.current) return onSaved(saved.current);
		if (!dirty && !sending.current) return onClose();
		// Back consumed the guard. Keep the editor protected during confirmation and upload.
		history.pushState({ ...history.state, attachmentPreview: preview.current }, "");
		if (!sending.current) {
			voice.finishBeforeClose();
			setDiscard((open) => !open);
		}
	});
	useLayoutEffect(() => {
		preview.current = history.state?.attachmentPreview;
	}, []);
	useEffect(() => {
		if (startWithPlace) setPickerOpen(true);
	}, [startWithPlace]);

	const addFiles = (files: FileList | null) => {
		if (!files || saving) return;
		const additions = Array.from(files, toUpload);
		setUploads((current) => [...current, ...additions]);
	};
	async function save() {
		if (!ready || pickerOpen || sending.current) return;
		if (uploads.length > 20) {
			setFailed(t("records.fileLimit"));
			return;
		}
		setFailed("");
		sending.current = true;
		setSaving(true);
		try {
			const attachmentIds: string[] = [];
			for (const upload of uploads) {
				if (upload.attachment) attachmentIds.push(upload.attachment.id);
				else if (upload.file) {
					const result = await api.uploadAttachment(upload.file, upload.id);
					attachmentIds.push(result.id);
					setUploads((prev) => prev.map((u) => (u.id === upload.id ? { ...u, attachment: result } : u)));
				}
			}
			const data: Omit<CreatePersonalRecordRequest, "clientNonce"> = {
				text: record && text === initialText ? (record.text ?? "") : text.trim(),
				url: record?.url && text === initialText ? record.url : (recordLinks(text)[0]?.href ?? ""),
				place: place.trim(),
				...(location ? { location } : {}),
				tags: combineTags(tags, tagText),
				attachmentIds,
			};
			if (record) await change.mutateAsync({ ...data, ...recordPinChange(record, pinned), location: location ?? null });
			else await create.mutateAsync({ ...data, pinned, clientNonce: nonce });
			if (pinned !== !!record?.pinned)
				notice({ key: record?.id ?? nonce, text: t(pinned ? "records.pinnedToHome" : "records.unpinnedAndKept") });
			// Pop only this editor before the parent may navigate from Revisit to Records.
			saved.current = data.tags ?? [];
			if (preview.current && history.state?.attachmentPreview === preview.current) history.back();
			else onSaved(saved.current);
		} catch {
			setFailed(t("records.failed"));
			sending.current = false;
			setSaving(false);
		}
	}

	return (
		<>
			<Overlay
				open
				onClose={close}
				title={t(record ? "records.edit" : "records.add")}
				mode={mode}
				size="wide"
				closeLabel={t("app.close")}
				mobileBackLabel={t("app.back")}
				headerAction={
					<button
						type="button"
						className="record-save"
						disabled={!ready || saving || pickerOpen}
						onClick={() => void save()}
					>
						{saving ? <Spinner /> : t("app.save")}
					</button>
				}
			>
				<fieldset
					ref={draft}
					disabled={saving || pickerOpen}
					className="record-draft"
					onDragOver={(e) => {
						if (e.dataTransfer.types.includes("Files")) e.preventDefault();
					}}
					onDrop={(e) => {
						if (!e.dataTransfer.files.length) return;
						e.preventDefault();
						e.stopPropagation();
						addFiles(e.dataTransfer.files);
					}}
					onPaste={(e) => {
						if (!e.clipboardData.files.length) return;
						e.preventDefault();
						e.stopPropagation();
						addFiles(e.clipboardData.files);
					}}
				>
					<div className="record-write">
						{person && <Avatar size={36} src={person.avatarUrl} name={person.displayName} />}
						<textarea
							placeholder={t("records.placeholder")}
							aria-label={t("records.placeholder")}
							rows={4}
							onKeyDown={(e) => {
								if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
									e.preventDefault();
									void save();
								}
							}}
							value={text}
							onChange={(e) => setText(e.target.value)}
						/>
					</div>
					{uploads.length > 0 && (
						<div className="record-uploads" inert={voice.active}>
							{uploads.map((u) => (
								<Preview
									key={u.id}
									upload={u}
									onRetake={() => startVoice(u.id)}
									onRemove={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))}
								/>
							))}
						</div>
					)}
					{(place || location) && (
						<div className="record-selected-place">
							<button type="button" disabled={voice.active} onClick={() => setPickerOpen(true)}>
								<MapPin size={18} aria-hidden />
								<span>{place || t("records.located")}</span>
							</button>
							<IconButton
								aria-label={t(place ? "records.removePlace" : "records.removeCoords")}
								onClick={() => {
									setPlace("");
									setLocation(undefined);
								}}
							>
								<X />
							</IconButton>
						</div>
					)}
					{(showTags || tags.length > 0) && (
						<TagEditor
							tags={tags}
							setTags={setTags}
							text={tagText}
							setText={setTagText}
							open={showTags}
							setOpen={setShowTags}
						/>
					)}
					<input
						hidden
						type="file"
						accept="image/*,video/*"
						multiple
						ref={photo}
						onChange={(e) => {
							addFiles(e.target.files);
							e.target.value = "";
						}}
					/>
					<input
						hidden
						type="file"
						multiple
						ref={attachment}
						onChange={(e) => {
							addFiles(e.target.files);
							e.target.value = "";
						}}
					/>
					{voice.controls || (
						<div className="record-tools">
							<button type="button" onClick={() => photo.current?.click()}>
								<ImagePlus />
								{t("records.photo")}
							</button>
							<button type="button" onClick={() => attachment.current?.click()}>
								<Paperclip />
								{t("records.file")}
							</button>
							<button type="button" onClick={() => startVoice()}>
								<AudioLines />
								{t("records.voice")}
							</button>
							<button type="button" onClick={() => setPickerOpen(true)}>
								<MapPin />
								{t("records.place")}
							</button>
							<button type="button" onClick={() => setShowTags(true)}>
								<Hash />
								{t("records.tag")}
							</button>
						</div>
					)}
					<div className="record-privacy">
						<LockKeyhole aria-hidden />
						{t("records.private")}
					</div>
					<label htmlFor={pinnedId} className="record-option">
						<Pin aria-hidden />
						{t("records.pinHere")}
						<Switch id={pinnedId} className="ms-auto" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
					</label>
					{failed && <p role="alert">{failed}</p>}
				</fieldset>
			</Overlay>
			{pickerOpen && (
				<RecordPlacePicker
					place={place}
					location={location}
					onChange={(name, coords) => {
						setPlace(name);
						setLocation(coords);
					}}
					onClose={() => setPickerOpen(false)}
				/>
			)}
			{discard && (
				<ConfirmDialog
					open
					title={t("records.discard")}
					body={t("records.discardBody")}
					confirmLabel={t("records.discardAction")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					backLabel={t("app.back")}
					onConfirm={onClose}
					onCancel={() => setDiscard(false)}
				/>
			)}
		</>
	);
}

function combineTags(tags: string[], text: string) {
	return [...new Set([...tags, ...text.split(/[\s,#，]+/).filter(Boolean)])];
}

function TagEditor({
	tags,
	setTags,
	text,
	setText,
	open,
	setOpen,
}: {
	tags: string[];
	setTags: (tags: string[]) => void;
	text: string;
	setText: (text: string) => void;
	open: boolean;
	setOpen: (open: boolean) => void;
}) {
	const { t } = useTranslation();
	const { tags: all } = useRecordTags();
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (open) input.current?.focus();
	}, [open]);
	const filter = text.trim().replace(/^#+/, "");
	const matches = all
		.filter(({ name }) => !tags.includes(name) && name.toLowerCase().includes(filter.toLowerCase()))
		.slice(0, 6);
	function add(next: string[]) {
		setTags(next);
		setText("");
		input.current?.focus();
	}
	return (
		<div className="record-tag-editor">
			{tags.map((name) => (
				<button
					type="button"
					key={name}
					aria-label={t("records.removeTag", { tag: name })}
					onClick={() => setTags(tags.filter((tag) => tag !== name))}
				>
					#{name}
					<X size={14} />
				</button>
			))}
			{open ? (
				<>
					<input
						ref={input}
						value={text}
						placeholder={t("records.enterTags")}
						onChange={(e) => setText(e.target.value)}
						onKeyDown={(e) => {
							if (e.nativeEvent.isComposing) return;
							if (e.key === "Enter") {
								e.preventDefault();
								add(combineTags(tags, text));
							}
						}}
					/>
					<div>
						{filter &&
							!/[\s,#，]/.test(filter) &&
							!tags.includes(filter) &&
							!all.some((item) => item.name === filter) && (
								<button type="button" onClick={() => add(combineTags(tags, text))}>
									{t("records.createTag", { tag: filter })}
								</button>
							)}
						{matches.map(({ name }) => (
							<button key={name} type="button" onClick={() => add([...tags, name])}>
								#{name}
							</button>
						))}
					</div>
				</>
			) : (
				<button type="button" onClick={() => setOpen(true)}>
					+ {t("records.addTag")}
				</button>
			)}
		</div>
	);
}
