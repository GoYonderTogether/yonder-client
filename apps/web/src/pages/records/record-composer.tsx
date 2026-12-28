import type { Attachment, CreatePersonalRecordRequest, PersonalRecord } from "@yonder/protocol";
import { Avatar, IconButton, Spinner, Switch } from "@yonder/ui-components";
import { useApi, usePerson } from "@yonder/ui-data";
import { ConfirmDialog, Overlay, useShellChrome } from "@yonder/ui-shell";
import {
	AudioLines,
	CalendarClock,
	Crosshair,
	File,
	Hash,
	ImagePlus,
	Link2,
	LockKeyhole,
	MapPin,
	Paperclip,
	Pin,
	X,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStartRecording } from "../../features/meetings/meeting-recording-host.tsx";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { usePreviewHistory } from "../../preview/use-preview-history.ts";
import { recordPinChange } from "./record-marks.ts";
import { dateKey, recordDate, wallTime } from "./record-time.ts";
import { useRecordActions } from "./records-api.ts";

type Upload = { id: string; file?: File; attachment?: Attachment };
const toUpload = (file: File): Upload => ({ id: crypto.randomUUID(), file });
type Field = "place" | "url" | "tags" | "at";

function Preview({ upload, onRemove }: { upload: Upload; onRemove: () => void }) {
	const { t } = useTranslation();
	const [image, setImage] = useState("");
	const { file, attachment } = upload;
	const name = file?.name ?? attachment?.name ?? "";
	useEffect(() => {
		if (!file?.type.startsWith("image/")) return;
		const src = URL.createObjectURL(file);
		setImage(src);
		return () => URL.revokeObjectURL(src);
	}, [file]);
	return (
		<div className="record-preview">
			{image ? (
				<img alt={name} src={image} />
			) : (
				<>
					<File size={18} aria-hidden />
					<span>{name}</span>
				</>
			)}
			<IconButton aria-label={t("records.removeFile", { name })} onClick={onRemove}>
				<X />
			</IconButton>
		</div>
	);
}

function validURL(value: string) {
	try {
		const url = new URL(value);
		return !url.username && !url.password && (url.protocol === "https:" || url.protocol === "http:");
	} catch {
		return false;
	}
}

function localDate(value: string) {
	return `${dateKey(recordDate(value))}T${wallTime(value)}`;
}

export function RecordComposer({
	record,
	files,
	startWithPlace,
	onClose,
	onSaved,
}: {
	record?: PersonalRecord | undefined;
	files?: File[] | undefined;
	startWithPlace: boolean;
	onClose: () => void;
	onSaved: () => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const api = useApi();
	const startRecording = useStartRecording();
	const { change, create } = useRecordActions();
	const notice = useAppNotice();
	const pinnedId = useId();
	const audio = useRef<HTMLInputElement>(null);
	const photo = useRef<HTMLInputElement>(null);
	const attachment = useRef<HTMLInputElement>(null);
	const [nonce] = useState(() => crypto.randomUUID());
	const [text, setText] = useState(record?.text ?? "");
	const [uploads, setUploads] = useState<Upload[]>(
		() => record?.attachments.map((a) => ({ id: a.id, attachment: a })) ?? files?.map(toUpload) ?? [],
	);
	const [place, setPlace] = useState(record?.place ?? "");
	const [location, setLocation] = useState(record?.location);
	const [url, setUrl] = useState(record?.url ?? "");
	const [tags, setTags] = useState(record?.tags.join(" ") ?? "");
	const [at, setAt] = useState(record ? localDate(record.at) : "");
	const [field, setField] = useState<Field | undefined>(startWithPlace ? "place" : undefined);
	const [pinned, setPinned] = useState(!!record?.pinned);
	const [locating, setLocating] = useState(false);
	const [failed, setFailed] = useState("");
	const [saving, setSaving] = useState(false);
	const [discard, setDiscard] = useState(false);
	const sending = useRef(false);
	const ready = !!(text.trim() || uploads.length || url.trim() || place.trim() || location);
	const dirty =
		text !== (record?.text ?? "") ||
		place !== (record?.place ?? "") ||
		location !== record?.location ||
		url !== (record?.url ?? "") ||
		tags !== (record?.tags.join(" ") ?? "") ||
		at !== (record ? localDate(record.at) : "") ||
		pinned !== !!record?.pinned ||
		uploads.length !== (record?.attachments.length ?? 0) ||
		uploads.some((u) => u.file);
	const canRecord = !record && !dirty && startRecording;
	const close = () => {
		if (!saving) {
			if (dirty) setDiscard(true);
			else onClose();
		}
	};
	const preview = useRef<string>("");
	const saved = useRef(false);
	usePreviewHistory(() => {
		if (saved.current) return onSaved();
		if (!dirty && !sending.current) return onClose();
		// Back consumed the guard. Keep the editor protected during confirmation and upload.
		history.pushState({ ...history.state, attachmentPreview: preview.current }, "");
		if (!sending.current) setDiscard((open) => !open);
	});
	useLayoutEffect(() => {
		preview.current = history.state?.attachmentPreview;
	}, []);

	const addFiles = (files: FileList | null) => {
		if (!files || saving) return;
		const additions = Array.from(files, toUpload);
		setUploads((current) => [...current, ...additions]);
	};
	function locate() {
		const unavailable = () => {
			setLocating(false);
			setFailed(t("records.locateFailed"));
		};
		if (!navigator.geolocation) return unavailable();
		setFailed("");
		setLocating(true);
		navigator.geolocation.getCurrentPosition(
			({ coords }) => {
				setLocation({ lat: coords.latitude, lng: coords.longitude });
				setLocating(false);
			},
			unavailable,
			{ timeout: 10_000 },
		);
	}
	async function save() {
		if (!ready || locating || sending.current) return;
		if (uploads.length > 20) {
			setFailed(t("records.fileLimit"));
			return;
		}
		const link = url.trim();
		if (link && !validURL(link)) {
			setFailed(t("records.urlError"));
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
				text: text.trim(),
				url: link || (validURL(text.trim()) ? text.trim() : ""),
				place: place.trim(),
				...(location ? { location } : {}),
				tags: [...new Set(tags.split(/[\s,#，]+/).filter(Boolean))],
				...(at && (!record || at !== localDate(record.at)) ? { at: new Date(at).toISOString() } : {}),
				attachmentIds,
			};
			if (record) await change.mutateAsync({ ...data, ...recordPinChange(record, pinned), location: location ?? null });
			else await create.mutateAsync({ ...data, pinned, clientNonce: nonce });
			if (pinned !== !!record?.pinned)
				notice({ key: record?.id ?? nonce, text: t(pinned ? "records.pinnedToHome" : "records.unpinnedAndKept") });
			// Pop only this editor before the parent may navigate from Revisit to Records.
			saved.current = true;
			if (preview.current && history.state?.attachmentPreview === preview.current) history.back();
			else onSaved();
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
						disabled={!ready || locating || saving}
						onClick={() => void save()}
					>
						{saving ? <Spinner /> : t("app.save")}
					</button>
				}
			>
				<fieldset
					disabled={saving}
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
						<div className="record-uploads">
							{uploads.map((u) => (
								<Preview
									key={u.id}
									upload={u}
									onRemove={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))}
								/>
							))}
						</div>
					)}
					{(field === "url" || url) && (
						<label>
							<Link2 />
							<input
								type="url"
								placeholder={t("records.enterUrl")}
								value={url}
								onChange={(e) => setUrl(e.target.value)}
							/>
						</label>
					)}
					{(field === "place" || place || location) && (
						<label>
							<MapPin />
							<input placeholder={t("records.enterPlace")} value={place} onChange={(e) => setPlace(e.target.value)} />
							{location ? (
								<button type="button" onClick={() => setLocation(undefined)} aria-label={t("records.removeCoords")}>
									{t("records.located")}
									<X size={14} />
								</button>
							) : (
								<IconButton aria-label={t("records.geolocate")} disabled={locating} onClick={locate}>
									{locating ? <Spinner /> : <Crosshair />}
								</IconButton>
							)}
						</label>
					)}
					{(field === "tags" || tags) && (
						<label>
							<Hash />
							<input placeholder={t("records.enterTags")} value={tags} onChange={(e) => setTags(e.target.value)} />
						</label>
					)}
					{(field === "at" || at) && (
						<label>
							<CalendarClock />
							<input
								type="datetime-local"
								aria-label={t("records.when")}
								value={at}
								onChange={(e) => setAt(e.target.value)}
							/>
							{!record && (
								<IconButton
									aria-label={t("records.resetTime")}
									onClick={() => {
										setField(undefined);
										setAt("");
									}}
								>
									<X />
								</IconButton>
							)}
						</label>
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
					<input
						hidden
						type="file"
						accept="audio/*"
						multiple
						ref={audio}
						onChange={(e) => {
							addFiles(e.target.files);
							e.target.value = "";
						}}
					/>
					<div className="record-tools">
						<button type="button" onClick={() => photo.current?.click()}>
							<ImagePlus />
							{t("records.photo")}
						</button>
						<button type="button" onClick={() => attachment.current?.click()}>
							<Paperclip />
							{t("records.file")}
						</button>
						<button
							type="button"
							onClick={() => {
								if (!canRecord) {
									audio.current?.click();
									return;
								}
								onClose();
								canRecord();
							}}
						>
							<AudioLines />
							{t(canRecord ? "records.voice" : "recall.audio")}
						</button>
						<button type="button" onClick={() => setField("url")}>
							<Link2 />
							{t("records.link")}
						</button>
						<button type="button" onClick={() => setField("place")}>
							<MapPin />
							{t("records.place")}
						</button>
						<button type="button" onClick={() => setField("tags")}>
							<Hash />
							{t("records.tag")}
						</button>
						<button
							type="button"
							title={t("records.chooseTime")}
							onClick={() => {
								setField("at");
								if (!at) setAt(localDate(new Date().toISOString()));
							}}
						>
							<CalendarClock />
							{t("records.time")}
						</button>
					</div>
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
