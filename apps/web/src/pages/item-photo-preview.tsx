import type { ConnectorWatchItem, ItemDetail } from "@yonder/protocol";
import { useConnectors, useData } from "@yonder/ui-data";
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { subscribeForeground } from "../lib/foreground.ts";
import { getIphonePhotoAccess, isIphoneAttachmentHost, readIphonePhotoThumbnail } from "../lib/ios-chat-attachments.ts";
import { onLocalFilesChanged, useLocalFilesContext } from "../lib/local-files.ts";

interface Source {
	itemId: string;
	deviceId: string;
	connectionId: string;
	grantRevision: number;
}

type Sample = Omit<Source, "itemId"> & { photos: { id: string; createdAt: string | null }[] };

export function ItemPhotoPreview({ item, watch }: { item: ItemDetail; watch: ConnectorWatchItem | undefined }) {
	const intake = item.connectorIntake;
	if (
		item.photoPreviewAvailable !== true ||
		!isIphoneAttachmentHost() ||
		!watch?.online ||
		!watch.deviceId ||
		item.source !== "conversation" ||
		!item.id ||
		item.id !== item.conversationId ||
		item.id !== watch.sessionId ||
		watch.connectorId !== "apple-photos" ||
		intake?.connectorId !== watch.connectorId ||
		intake.deviceId !== watch.deviceId ||
		item.pause?.reason === "connector_permission_denied"
	)
		return null;
	return <LocalPreview itemId={item.id} deviceId={watch.deviceId} />;
}

function LocalPreview({ itemId, deviceId }: Pick<Source, "itemId" | "deviceId">) {
	const local = useLocalFilesContext();
	const connections = useConnectors({ apple: true, android: true, enabled: local?.deviceId === deviceId });
	if (
		local?.deviceId !== deviceId ||
		!connections.isSuccess ||
		connections.isPlaceholderData ||
		connections.isPaused ||
		connections.data.snapshotUnavailable
	)
		return null;
	const grant = connections.data.items.find(
		(entry) => entry.deviceId === deviceId && entry.connectorId === "apple-photos" && entry.status === "online",
	);
	if (!grant?.id || !Number.isSafeInteger(grant.revision)) return null;
	const scope = JSON.stringify([
		local.ownerId,
		local.sessionId,
		deviceId,
		itemId,
		grant.id,
		grant.revision,
		grant.accessMode,
	]);
	return (
		<PreviewButton
			key={scope}
			itemId={itemId}
			deviceId={deviceId}
			connectionId={grant.id}
			grantRevision={grant.revision}
		/>
	);
}

function PreviewButton(source: Source) {
	const { t } = useTranslation();
	const [state, setState] = useState<"hidden" | "closed" | "full" | "limited">("hidden");
	const generation = useRef(0);
	const hide = useCallback(() => {
		generation.current++;
		setState("hidden");
	}, []);
	const verify = useCallback(
		async (expand = false) => {
			hide();
			if (document.visibilityState !== "visible") return;
			const attempt = generation.current;
			const access = await getIphonePhotoAccess().catch(() => undefined);
			if (attempt === generation.current && (access === "full" || access === "limited"))
				setState(expand ? access : "closed");
		},
		[hide],
	);
	useEffect(() => {
		let revoked = false;
		const refresh = () => {
			if (!revoked) void verify();
		};
		const unsubscribe = onLocalFilesChanged((id) => {
			if (id === source.connectionId) {
				revoked = true;
				hide();
			} else if (!id) refresh();
		});
		const stopForeground = subscribeForeground(refresh);
		window.addEventListener("yonder-ios-photo-library-change", refresh);
		window.addEventListener("pagehide", hide);
		window.addEventListener("pageshow", refresh);
		refresh();
		return () => {
			generation.current++;
			unsubscribe();
			stopForeground();
			window.removeEventListener("yonder-ios-photo-library-change", refresh);
			window.removeEventListener("pagehide", hide);
			window.removeEventListener("pageshow", refresh);
		};
	}, [hide, verify, source.connectionId]);
	if (state === "hidden") return null;
	const open = state !== "closed";
	return (
		<div className="flex flex-col gap-[var(--spacing-1)]">
			<button
				type="button"
				className="flex w-full items-center justify-between pt-[var(--spacing-1)] text-caption text-[var(--color-accent-text)] before:absolute before:inset-0 hover:underline"
				aria-expanded={open}
				onClick={() => (open ? setState("closed") : void verify(true))}
			>
				{t(open ? "tasks.photoPreview.close" : "tasks.photoPreview.open")}
				<ChevronRight size={16} aria-hidden className={open ? "rotate-90" : undefined} />
			</button>
			<p className="text-caption text-[var(--color-text-secondary)]">
				{t(open ? "tasks.photoPreview.scope" : "tasks.photoPreview.download")}
			</p>
			{open ? <Thumbnails {...source} access={state} hide={hide} /> : null}
		</div>
	);
}

function Thumbnails({
	itemId,
	deviceId,
	connectionId,
	grantRevision,
	access,
	hide,
}: Source & { access: "full" | "limited"; hide: () => void }) {
	const { client } = useData();
	const { t } = useTranslation();
	const [images, setImages] = useState<Sample["photos"]>();
	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;

		async function read() {
			const sample = await client.request<Sample>(`/v1/items/${encodeURIComponent(itemId)}/photo-preview`, { signal });
			if (
				signal.aborted ||
				sample.deviceId !== deviceId ||
				sample.connectionId !== connectionId ||
				sample.grantRevision !== grantRevision
			)
				return [];
			if ((await getIphonePhotoAccess().catch(() => undefined)) !== access) {
				if (!signal.aborted) hide();
				return [];
			}
			return sample.photos.slice(0, 6);
		}
		void read()
			.catch(() => [])
			.then((result) => {
				if (!signal.aborted) setImages(result);
			});
		return () => controller.abort();
	}, [client, itemId, deviceId, connectionId, grantRevision, access, hide]);
	if (!images?.length)
		return <p role="status">{t(images ? "tasks.photoPreview.unavailable" : "tasks.photoPreview.loading")}</p>;
	return (
		<div className="grid grid-cols-3 gap-[var(--spacing-1)]">
			{images.map(({ id }, index) => (
				<Thumbnail key={id} id={id} number={index + 1} />
			))}
		</div>
	);
}

// PhotoKit rechecks visibility when the download completes. Give each iCloud
// request its own lifetime so a missing or slow asset cannot hold up its peers.
function Thumbnail({ id, number }: { id: string; number: number }) {
	const { t } = useTranslation();
	const [src, setSrc] = useState<string | null>();
	useEffect(() => {
		let active = true;
		let url: string | undefined;
		const fail = () => {
			if (!active) return;
			active = false;
			setSrc(null);
		};
		const timer = window.setTimeout(fail, 15000);
		void readIphonePhotoThumbnail(id)
			.then((blob) => {
				if (!active) return;
				if (!blob?.size) return fail();
				url = URL.createObjectURL(blob);
				setSrc(url);
			})
			.catch(fail)
			.finally(() => window.clearTimeout(timer));
		return () => {
			active = false;
			window.clearTimeout(timer);
			if (url) URL.revokeObjectURL(url);
		};
	}, [id]);
	return src ? (
		<img
			className="aspect-square w-full rounded-lg object-cover"
			src={src}
			alt={t("tasks.photoPreview.sample", { number })}
			onError={() => setSrc(null)}
		/>
	) : (
		<span
			className="flex aspect-square items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-caption text-[var(--color-text-secondary)]"
			role="status"
		>
			{t(src === null ? "tasks.photoPreview.failed" : "tasks.photoPreview.waiting")}
		</span>
	);
}
