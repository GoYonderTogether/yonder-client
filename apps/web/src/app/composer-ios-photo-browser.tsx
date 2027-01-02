import { Check, ChevronDown, ChevronLeft, Maximize2, Minimize2, Play, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	getIphonePhotoAccess,
	type IosAttachmentIssue,
	type IosPhotoAccess,
	type IosPhotoAlbum,
	type IosRecentPhoto,
	listIphonePhotoAlbums,
	listIphonePhotos,
	manageIphonePhotoAccess,
	readIphonePhotoThumbnail,
} from "../lib/ios-chat-attachments.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { usePhotoGestures } from "../preview/use-photo-gestures.ts";
import { PhotoEditor } from "./photo-editor.tsx";
import "./composer-ios-photo.css";

const PAGE_SIZE = 48;

type PreviewState = { mode: "album"; index: number } | { mode: "selected"; ids: string[]; index: number } | null;

function formatDuration(seconds: number | null | undefined): string {
	if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
	const total = Math.floor(seconds);
	const mins = Math.floor(total / 60);
	const secs = total % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function IosComposerPhotoBrowser({
	direct,
	busy,
	limit,
	issue,
	onClose,
	onSelectOnce,
	onSend,
}: {
	direct: boolean;
	busy: boolean;
	limit: number;
	issue: IosAttachmentIssue | undefined;
	onClose: () => void;
	onSelectOnce: () => void;
	onSend: (ids: string[], original: boolean, editedFiles?: ReadonlyMap<string, File>) => void;
}) {
	const { t } = useTranslation();
	const [access, setAccess] = useState<IosPhotoAccess | "checking" | "failed">("checking");
	const [albums, setAlbums] = useState<IosPhotoAlbum[]>([]);
	const [albumId, setAlbumId] = useState<string | null>(null);
	const [showAlbums, setShowAlbums] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const [sendOriginal, setSendOriginal] = useState(false);
	const [refreshCount, setRefreshCount] = useState(0);
	const [permissionBusy, setPermissionBusy] = useState(false);
	const [photos, setPhotos] = useState<IosRecentPhoto[]>([]);
	const [nextOffset, setNextOffset] = useState(0);
	const [more, setMore] = useState(false);
	const [pageBusy, setPageBusy] = useState(false);
	const [pageFailed, setPageFailed] = useState(false);
	const [selected, setSelected] = useState<string[]>([]);
	const [photoMeta, setPhotoMeta] = useState<Record<string, IosRecentPhoto>>({});
	const [preview, setPreview] = useState<PreviewState>(null);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editedFiles, setEditedFiles] = useState<Map<string, File>>(() => new Map());
	const [chromeVisible, setChromeVisible] = useState(true);
	const accessEpoch = useRef(0);
	const pageEpoch = useRef(0);
	const permissionAction = useRef(false);
	const refreshQueued = useRef(false);
	const paging = useRef(false);
	const moreControl = useRef<HTMLDivElement>(null);
	const scrollBody = useRef<HTMLDivElement>(null);

	const refresh = useCallback(async function recheck(action?: "manage" | "retry") {
		if (permissionAction.current) {
			refreshQueued.current = true;
			return;
		}
		const epoch = ++accessEpoch.current;
		if (action) {
			permissionAction.current = true;
			setPermissionBusy(true);
		}
		try {
			if (action === "manage") await manageIphonePhotoAccess();
			const permission = await getIphonePhotoAccess();
			const permitted = permission === "full" || permission === "limited";
			const available = permitted ? await listIphonePhotoAlbums().catch(() => []) : [];
			if (epoch !== accessEpoch.current) return;
			setAccess(permission);
			setAlbums(available ?? []);
			setAlbumId((current) => (available?.some((album) => album.id && album.id === current) ? current : null));
			if (!permitted) setSelected([]);
			setRefreshCount((current) => current + 1);
		} catch {
			if (epoch === accessEpoch.current) setAccess("failed");
		} finally {
			if (action) {
				permissionAction.current = false;
				if (epoch === accessEpoch.current) {
					setPermissionBusy(false);
					if (refreshQueued.current) {
						refreshQueued.current = false;
						void recheck();
					}
				}
			}
		}
	}, []);

	useEffect(() => {
		void refresh();
		const resume = () => {
			if (document.visibilityState === "visible") void refresh();
		};
		window.addEventListener("focus", resume);
		window.addEventListener("yonder-ios-photo-library-change", resume);
		document.addEventListener("visibilitychange", resume);
		return () => {
			accessEpoch.current += 1;
			window.removeEventListener("focus", resume);
			window.removeEventListener("yonder-ios-photo-library-change", resume);
			document.removeEventListener("visibilitychange", resume);
		};
	}, [refresh]);

	const permitted = access === "full" || access === "limited";
	const loadPage = useCallback(async (id: string | null, offset: number) => {
		if (paging.current) return;
		const epoch = pageEpoch.current;
		paging.current = true;
		setPageBusy(true);
		setPageFailed(false);
		try {
			const page = await listIphonePhotos(id, offset, PAGE_SIZE);
			if (pageEpoch.current !== epoch) return;
			setPhotoMeta((prev) => {
				const next = { ...prev };
				for (const item of page.assets) next[item.id] = item;
				return next;
			});
			setPhotos((previous) => {
				if (!offset) return page.assets;
				const ids = new Set(previous.map((photo) => photo.id));
				return [...previous, ...page.assets.filter((photo) => !ids.has(photo.id))];
			});
			setNextOffset(offset + page.assets.length);
			setMore(page.more && page.assets.length > 0);
		} catch {
			if (pageEpoch.current === epoch) setPageFailed(true);
		} finally {
			if (pageEpoch.current === epoch) {
				paging.current = false;
				setPageBusy(false);
			}
		}
	}, []);

	useEffect(() => {
		setPhotos([]);
		setMore(false);
		setPageFailed(false);
		setPageBusy(false);
		if (permitted && refreshCount) void loadPage(albumId, 0);
		return () => {
			pageEpoch.current += 1;
			paging.current = false;
		};
	}, [albumId, loadPage, permitted, refreshCount]);

	useEffect(() => {
		const target = moreControl.current;
		if (!more || preview !== null || !target || pageBusy || pageFailed || typeof IntersectionObserver === "undefined")
			return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) void loadPage(albumId, nextOffset);
			},
			{ root: scrollBody.current, rootMargin: "320px 0px" },
		);
		observer.observe(target);
		return () => observer.disconnect();
	}, [albumId, loadPage, pageBusy, pageFailed, more, nextOffset, preview]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (editingId) return;
			if (event.key === "Escape") {
				if (busy) return;
				if (preview !== null) setPreview(null);
				else if (showAlbums) setShowAlbums(false);
				else onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [busy, editingId, onClose, preview, showAlbums]);

	function toggleSelect(id: string) {
		setSelected((items) => {
			if (items.includes(id)) return items.filter((item) => item !== id);
			if (items.length >= limit) return items;
			return [...items, id];
		});
	}

	function changeAlbum(id: string | null) {
		setAlbumId(id || null);
		setShowAlbums(false);
		if (scrollBody.current) scrollBody.current.scrollTop = 0;
	}

	function submitSend(ids: string[]) {
		if (!ids.length || busy || ids.length > limit) return;
		onSend(ids, sendOriginal, editedFiles.size ? editedFiles : undefined);
	}

	const normalizedAlbums = useMemo(() => {
		const recents = albums.find((a) => !a.id || a.id === "recents");
		const others = albums.filter((a) => a.id && a.id !== "recents");
		return { recents, others };
	}, [albums]);

	const activeAlbumTitle = albumId
		? (albums.find((album) => album.id === albumId)?.title ?? t("composerAttachments.recentPhotos"))
		: (normalizedAlbums.recents?.title ?? t("composerAttachments.recentPhotos"));

	const status =
		access === "checking" || permissionBusy || (pageBusy && !photos.length)
			? t("composerAttachments.loadingPhotos")
			: pageFailed || access === "failed"
				? t("composerAttachments.photosUnavailable")
				: access === "restricted"
					? t("composerAttachments.photosRestricted")
					: access === "limited"
						? t("composerAttachments.limitedPhotos")
						: access === "full" && !photos.length
							? t("composerAttachments.noPhotos")
							: undefined;
	const action =
		access === "failed"
			? { label: t("app.retry"), run: () => void refresh("retry") }
			: pageFailed
				? { label: t("app.retry"), run: () => void loadPage(albumId, photos.length ? nextOffset : 0) }
				: access === "limited"
					? { label: t("composerAttachments.manageRecentPhotos"), run: () => void refresh("manage") }
					: undefined;
	const canPickOnce =
		!selected.length && access !== "checking" && (access !== "full" || pageFailed || (!photos.length && !pageBusy));
	const errorKey =
		issue === "fileTooLarge" || issue === "tooManyFiles" ? `chat.${issue}` : issue && `composerAttachments.${issue}`;

	const sendLabel = direct
		? selected.length
			? t("composerAttachments.sendPhotosCount", { count: selected.length })
			: t("composerAttachments.sendPhotos")
		: selected.length
			? t("composerAttachments.addPhotos", { count: selected.length })
			: t("composerAttachments.add");

	const previewItems = preview ? (preview.mode === "selected" ? preview.ids : photos.map((p) => p.id)) : [];
	const currentPreviewId = preview ? previewItems[preview.index] : undefined;
	const currentPreviewMeta = currentPreviewId ? photoMeta[currentPreviewId] : undefined;
	const currentIsVideo = currentPreviewMeta?.mediaType === "video";
	const recentsCoverId = normalizedAlbums.recents?.coverId ?? photos[0]?.id;

	if (editingId) {
		return (
			<EditorLayer
				id={editingId}
				editedFile={editedFiles.get(editingId)}
				onCancel={() => setEditingId(null)}
				onComplete={(blob) => {
					const file = new File([blob], `edited-${Date.now()}.jpg`, { type: "image/jpeg" });
					setEditedFiles((prev) => {
						const next = new Map(prev);
						next.set(editingId, file);
						return next;
					});
					setSelected((prev) => (prev.includes(editingId) ? prev : prev.length < limit ? [...prev, editingId] : prev));
					setEditingId(null);
				}}
			/>
		);
	}

	if (preview && currentPreviewId) {
		const stripIds = preview.mode === "selected" ? preview.ids : selected;
		const effectiveSendIds = selected.length ? selected : [currentPreviewId];
		const previewSendLabel = direct
			? t("composerAttachments.sendPhotosCount", { count: effectiveSendIds.length })
			: t("composerAttachments.addPhotos", { count: effectiveSendIds.length });
		const selectedOrder = selected.indexOf(currentPreviewId) + 1;

		return (
			<div
				className="photo-preview"
				role="dialog"
				aria-modal="true"
				aria-label={t("composerAttachments.previewSelected")}
			>
				{chromeVisible ? (
					<header className="photo-preview-top">
						<button
							type="button"
							className="photo-chrome-icon"
							aria-label={t("composerAttachments.backToPhotos")}
							onClick={() => setPreview(null)}
						>
							<ChevronLeft size={22} strokeWidth={1.9} aria-hidden="true" />
						</button>
						<span className="photo-preview-counter">
							{preview.index + 1} / {previewItems.length}
						</span>
						<button
							type="button"
							className={`photo-preview-select${selectedOrder ? " is-selected" : ""}`}
							aria-label={t("composerAttachments.selectPhoto", { number: preview.index + 1 })}
							aria-pressed={Boolean(selectedOrder)}
							disabled={busy || (!selectedOrder && selected.length >= limit)}
							onClick={() => toggleSelect(currentPreviewId)}
						>
							<span className="photo-badge-circle" aria-hidden="true">
								{selectedOrder || null}
							</span>
						</button>
					</header>
				) : null}

				<PreviewStage
					id={currentPreviewId}
					isVideo={currentIsVideo}
					editedFile={editedFiles.get(currentPreviewId)}
					canPrev={preview.index > 0}
					canNext={preview.index < previewItems.length - 1}
					onSwipe={(delta) =>
						setPreview((prev) => {
							if (!prev) return null;
							const nextIdx = Math.max(0, Math.min(previewItems.length - 1, prev.index + delta));
							return { ...prev, index: nextIdx };
						})
					}
					onTap={() => setChromeVisible((v) => !v)}
					onClose={() => setPreview(null)}
				/>

				{chromeVisible ? (
					<footer className="photo-preview-dock">
						{stripIds.length ? (
							<div className="photo-preview-strip">
								{stripIds.map((id) => {
									const isActive = id === currentPreviewId;
									const isChecked = selected.includes(id);
									return (
										<button
											key={id}
											type="button"
											className={`photo-strip-item${isActive ? " is-active" : ""}${!isChecked ? " is-dim" : ""}`}
											onClick={() => {
												const idx = previewItems.indexOf(id);
												if (idx >= 0) setPreview({ ...preview, index: idx });
											}}
										>
											<PhotoThumb id={id} editedFile={editedFiles.get(id)} />
										</button>
									);
								})}
							</div>
						) : null}
						<div className="photo-glass-actionbar">
							<button
								type="button"
								className="photo-ghost-pill"
								data-preview-edit
								disabled={busy || currentIsVideo}
								onClick={() => setEditingId(currentPreviewId)}
							>
								{t("composerAttachments.editPhoto")}
							</button>
							<button
								type="button"
								className={`photo-original-pill${sendOriginal ? " is-active" : ""}`}
								aria-pressed={sendOriginal}
								onClick={() => setSendOriginal((v) => !v)}
							>
								<span className="photo-original-ring" aria-hidden="true">
									{sendOriginal ? <span className="photo-original-dot" /> : null}
								</span>
								{t("composerAttachments.original")}
							</button>
							<button
								type="button"
								className="photo-primary-btn"
								disabled={busy || effectiveSendIds.length > limit}
								onClick={() => submitSend(effectiveSendIds)}
							>
								{previewSendLabel}
							</button>
						</div>
					</footer>
				) : null}
			</div>
		);
	}

	return (
		<div className="photo-picker-root">
			<button
				type="button"
				className="photo-picker-scrim"
				aria-label={t("composerAttachments.albumBack")}
				disabled={busy}
				onClick={onClose}
			/>
			<div
				className={`photo-picker-sheet${expanded ? " is-expanded" : ""}`}
				role="dialog"
				aria-modal="true"
				aria-label={t("composerAttachments.album")}
			>
				<div className="photo-picker-grabber-row">
					<button
						type="button"
						className="photo-picker-grabber"
						aria-label={t(expanded ? "composerAttachments.collapsePicker" : "composerAttachments.expandPicker")}
						onClick={() => setExpanded((v) => !v)}
					>
						<span className="photo-picker-grabber-bar" aria-hidden="true" />
					</button>
				</div>

				<header className="photo-picker-header">
					<button
						type="button"
						className="photo-header-icon"
						aria-label={t("composerAttachments.albumBack")}
						disabled={busy}
						onClick={onClose}
					>
						<X size={20} strokeWidth={1.9} aria-hidden="true" />
					</button>

					<button
						type="button"
						className={`photo-header-title photo-album-trigger${showAlbums ? " is-open" : ""}`}
						data-album-toggle
						aria-expanded={showAlbums}
						disabled={!permitted || !albums.length || busy}
						onClick={() => setShowAlbums((open) => !open)}
					>
						<span>{activeAlbumTitle}</span>
						{permitted && albums.length ? (
							<ChevronDown size={16} strokeWidth={1.9} className="photo-album-chevron" aria-hidden="true" />
						) : null}
					</button>

					<button
						type="button"
						className="photo-header-icon"
						data-expand-toggle
						aria-label={t(expanded ? "composerAttachments.collapsePicker" : "composerAttachments.expandPicker")}
						aria-pressed={expanded}
						onClick={() => setExpanded((v) => !v)}
					>
						{expanded ? (
							<Minimize2 size={18} strokeWidth={1.85} aria-hidden="true" />
						) : (
							<Maximize2 size={18} strokeWidth={1.85} aria-hidden="true" />
						)}
					</button>
				</header>

				<div className="photo-picker-body-wrap">
					{showAlbums ? (
						<div className="photo-album-overlay" role="menu">
							<button
								type="button"
								className="photo-album-scrim"
								aria-label={t("composerAttachments.albumBack")}
								onClick={() => setShowAlbums(false)}
							/>
							<div className="photo-album-panel">
								<button
									type="button"
									className="photo-album-row"
									role="menuitemradio"
									aria-checked={!albumId}
									onClick={() => changeAlbum(null)}
								>
									<span className="photo-album-cover">
										{recentsCoverId ? <PhotoThumb id={recentsCoverId} /> : null}
									</span>
									<span className="photo-album-meta">
										<span className="photo-album-title">
											{normalizedAlbums.recents?.title ?? t("composerAttachments.recentPhotos")}
										</span>
										{normalizedAlbums.recents?.count !== undefined ? (
											<span className="photo-album-count">({normalizedAlbums.recents.count})</span>
										) : null}
									</span>
									{!albumId ? <Check size={18} className="photo-album-check" aria-hidden="true" /> : null}
								</button>
								{normalizedAlbums.others.map((album) => (
									<button
										key={album.id}
										type="button"
										className="photo-album-row"
										role="menuitemradio"
										aria-checked={albumId === album.id}
										onClick={() => changeAlbum(album.id)}
									>
										<span className="photo-album-cover">
											{album.coverId ? <PhotoThumb id={album.coverId} /> : null}
										</span>
										<span className="photo-album-meta">
											<span className="photo-album-title">{album.title}</span>
											{album.count !== undefined ? <span className="photo-album-count">({album.count})</span> : null}
										</span>
										{albumId === album.id ? <Check size={18} className="photo-album-check" aria-hidden="true" /> : null}
									</button>
								))}
							</div>
						</div>
					) : null}

					<div ref={scrollBody} className="photo-picker-scroll">
						{errorKey ? (
							<p role="alert" className="photo-picker-error">
								{t(errorKey)}
							</p>
						) : null}
						{status || action || canPickOnce ? (
							<div className="photo-picker-state">
								{status ? <span role="status">{status}</span> : null}
								{canPickOnce ? (
									<button
										type="button"
										className="photo-picker-link"
										disabled={permissionBusy || busy}
										onClick={onSelectOnce}
									>
										{t("composerAttachments.pickPhotos")}
									</button>
								) : null}
								{action ? (
									<button
										type="button"
										className="photo-picker-link"
										disabled={permissionBusy || busy}
										onClick={action.run}
									>
										{action.label}
									</button>
								) : null}
							</div>
						) : null}

						<div className="photo-picker-grid">
							{photos.map((photo, index) => {
								const order = selected.indexOf(photo.id) + 1;
								const isVideo = photo.mediaType === "video";
								const dur = isVideo ? formatDuration(photo.duration) : "";
								return (
									<div key={photo.id} className={`photo-tile${order ? " is-selected" : ""}`}>
										<button
											type="button"
											className="photo-tile-open"
											aria-label={t("composerAttachments.preview", { name: index + 1 })}
											onClick={() => {
												setChromeVisible(true);
												setPreview({ mode: "album", index });
											}}
										>
											<PhotoThumb id={photo.id} editedFile={editedFiles.get(photo.id)} />
											{order ? <span className="photo-tile-selected-ring" aria-hidden="true" /> : null}
											{dur ? (
												<span className="photo-video-pill" aria-hidden="true">
													{dur}
												</span>
											) : null}
										</button>
										<button
											type="button"
											className={`photo-tile-badge${order ? " is-selected" : ""}`}
											data-photo-select
											aria-label={t("composerAttachments.selectPhoto", { number: index + 1 })}
											aria-pressed={Boolean(order)}
											disabled={busy || (!order && selected.length >= limit)}
											onClick={() => toggleSelect(photo.id)}
										>
											<span className="photo-badge-circle" aria-hidden="true">
												{order || null}
											</span>
										</button>
									</div>
								);
							})}
						</div>

						{more && !pageFailed ? (
							<div ref={moreControl} className="photo-picker-more">
								<button
									type="button"
									className="photo-picker-link"
									disabled={pageBusy || busy}
									onClick={() => void loadPage(albumId, nextOffset)}
								>
									{t("composerAttachments.morePhotos")}
								</button>
							</div>
						) : null}
					</div>
				</div>

				<footer className="photo-picker-footer">
					<div className="photo-glass-actionbar">
						<button
							type="button"
							className="photo-ghost-pill"
							data-preview-selected
							disabled={busy || !selected.length}
							onClick={() => {
								setChromeVisible(true);
								setPreview({ mode: "selected", ids: [...selected], index: 0 });
							}}
						>
							{selected.length
								? t("composerAttachments.previewSelectedCount", { count: selected.length })
								: t("composerAttachments.previewSelected")}
						</button>

						<button
							type="button"
							className={`photo-original-pill${sendOriginal ? " is-active" : ""}`}
							aria-pressed={sendOriginal}
							onClick={() => setSendOriginal((v) => !v)}
						>
							<span className="photo-original-ring" aria-hidden="true">
								{sendOriginal ? <span className="photo-original-dot" /> : null}
							</span>
							{t("composerAttachments.original")}
						</button>

						<button
							type="button"
							className="photo-primary-btn"
							disabled={busy || !selected.length || selected.length > limit}
							onClick={() => submitSend(selected)}
						>
							{sendLabel}
						</button>
					</div>
				</footer>
			</div>
		</div>
	);
}

function PhotoThumb({ id, editedFile }: { id: string; editedFile?: File | undefined }) {
	const [blob, setBlob] = useState<Blob>();
	const editedUrl = useObjectUrl(editedFile);
	const thumbUrl = useObjectUrl(editedFile ? undefined : blob);
	const url = editedUrl || thumbUrl;
	useEffect(() => {
		if (editedFile) return;
		let active = true;
		void readIphonePhotoThumbnail(id, false).then(
			(file) => {
				if (active) setBlob(file);
			},
			() => {},
		);
		return () => {
			active = false;
		};
	}, [id, editedFile]);
	return url ? <img src={url} alt="" draggable={false} /> : null;
}

function PreviewStage({
	id,
	isVideo,
	editedFile,
	canPrev,
	canNext,
	onSwipe,
	onTap,
	onClose,
}: {
	id: string;
	isVideo: boolean;
	editedFile?: File | undefined;
	canPrev: boolean;
	canNext: boolean;
	onSwipe: (delta: -1 | 1) => void;
	onTap: () => void;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const [display, setDisplay] = useState<{ id: string; blob?: Blob | undefined }>();
	const editedUrl = useObjectUrl(editedFile);
	const nativeUrl = useObjectUrl(editedFile ? undefined : display?.id === id ? display.blob : undefined);
	const url = editedUrl || nativeUrl;

	useEffect(() => {
		if (editedFile) return;
		let active = true;
		void readIphonePhotoThumbnail(id, true).then(
			(blob) => {
				if (active) setDisplay({ id, blob });
			},
			() => {
				if (active) setDisplay({ id });
			},
		);
		return () => {
			active = false;
		};
	}, [id, editedFile]);

	const { stageRef, scale, offset, dragX, dragY, dragging, handlers } = usePhotoGestures({
		resetKey: id,
		canPrev,
		canNext,
		onSwipe,
		onTap,
		onClose,
	});

	const dismissOpacity = dragY > 0 ? Math.max(0.25, 1 - dragY / 360) : 1;
	const dismissScale = dragY > 0 ? Math.max(0.75, 1 - dragY / 800) : 1;

	return (
		<div
			ref={stageRef}
			className={`photo-preview-stage${dragging ? " is-dragging" : ""}`}
			style={{ opacity: dismissOpacity }}
			{...handlers}
		>
			{url ? (
				<img
					src={url}
					alt={t("composerAttachments.previewSelected")}
					draggable={false}
					className="photo-preview-image"
					style={{
						transform: `translate(${offset.x + dragX}px, ${offset.y + dragY}px) scale(${scale * dismissScale})`,
					}}
				/>
			) : (
				<span role="status" className="photo-preview-loading">
					{t(display?.id === id ? "composerAttachments.photosUnavailable" : "composerAttachments.loadingPhotos")}
				</span>
			)}
			{isVideo ? (
				<span className="photo-preview-video-badge" aria-hidden="true">
					<Play size={28} fill="currentColor" />
				</span>
			) : null}
		</div>
	);
}

function EditorLayer({
	id,
	editedFile,
	onCancel,
	onComplete,
}: {
	id: string;
	editedFile?: File | undefined;
	onCancel: () => void;
	onComplete: (blob: Blob) => void;
}) {
	const [blob, setBlob] = useState<Blob>();
	const editedUrl = useObjectUrl(editedFile);
	const nativeUrl = useObjectUrl(editedFile ? undefined : blob);
	const url = editedUrl || nativeUrl;
	useEffect(() => {
		if (editedFile) return;
		let active = true;
		void readIphonePhotoThumbnail(id, true).then(
			(file) => {
				if (active) setBlob(file);
			},
			() => {},
		);
		return () => {
			active = false;
		};
	}, [id, editedFile]);
	if (!url) return null;
	return <PhotoEditor src={url} onCancel={onCancel} onComplete={onComplete} />;
}
