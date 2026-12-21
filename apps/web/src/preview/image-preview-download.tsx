import { Button, IconButton, Menu } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Check, ChevronDown, Download, FileCheck, Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { useAppNotice } from "../features/shared/notice.tsx";
import { subscribeForeground } from "../lib/foreground.ts";
import { checkPreviewImage, type SavedPreviewImage, savePreviewImage } from "../lib/image-preview-download.ts";
import type { PreviewFile } from "./file-kind.ts";
import { usePreviewTranslation } from "./preview-i18n.ts";

function readCopy(key: string): SavedPreviewImage | null {
	try {
		return JSON.parse(localStorage.getItem(key) ?? "null");
	} catch {
		return null;
	}
}

function rememberCopy(key: string, image: SavedPreviewImage | null) {
	try {
		if (image) localStorage.setItem(key, JSON.stringify(image));
		else localStorage.removeItem(key);
	} catch {
		// Keep the current preview usable when browser storage is unavailable.
	}
}

export function ImagePreviewDownload({ file }: { file: PreviewFile & { id: string } }) {
	const t = usePreviewTranslation();
	const notify = useAppNotice();
	const key = `yonder:image-preview-download:${file.id}`;
	const [saved, setSaved] = useState<SavedPreviewImage | null>(null);
	const [confirmed, setConfirmed] = useState(false);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (busy) return;
		const copy = saved ?? readCopy(key);
		if (!copy) return;
		let active = true;
		const check = () => {
			if (document.visibilityState === "hidden") return;
			void checkPreviewImage(copy).then(
				(exists) => {
					if (!active) return;
					if (exists) setSaved(copy);
					else {
						rememberCopy(key, null);
						setSaved(null);
						setConfirmed(false);
					}
				},
				() => {},
			);
		};
		check();
		const unsubscribe = subscribeForeground(check);
		return () => {
			active = false;
			unsubscribe();
		};
	}, [busy, key, saved]);

	useEffect(() => {
		if (!confirmed) return;
		const timer = window.setTimeout(() => setConfirmed(false), 3_000);
		return () => window.clearTimeout(timer);
	}, [confirmed]);

	async function download() {
		setBusy(true);
		try {
			const copy = await savePreviewImage(file.name, file.blob);
			rememberCopy(key, copy);
			setSaved(copy);
			setConfirmed(true);
		} catch {
			notify({ key: "image-preview-download", text: t("downloadFailed"), tone: "error" });
		} finally {
			setBusy(false);
		}
	}

	async function reveal() {
		if (!saved) return;
		setBusy(true);
		try {
			if (await checkPreviewImage(saved, true)) return;
			rememberCopy(key, null);
			setSaved(null);
		} catch {
			notify({ key: "image-preview-reveal", text: t("revealFailed"), tone: "error" });
		} finally {
			setBusy(false);
		}
	}

	if (confirmed && saved)
		return (
			<output
				aria-label={t("downloadComplete")}
				className="inline-flex h-[var(--control-sm)] w-[var(--spacing-12)] items-center justify-center rounded-[var(--radius-control-sm)] bg-[color-mix(in_srgb,var(--color-success)_12%,transparent)] text-[var(--color-success)]"
			>
				<Check size={ICON_SIZE.md} aria-hidden="true" />
			</output>
		);

	if (!saved)
		return (
			<IconButton
				size="sm"
				className="w-[var(--spacing-12)]!"
				disabled={busy}
				aria-busy={busy || undefined}
				aria-label={t("download")}
				title={t("download")}
				onClick={() => void download()}
			>
				<Download size={ICON_SIZE.md} aria-hidden="true" />
			</IconButton>
		);

	return (
		<Menu
			label={t("downloadActions")}
			items={[
				{ id: "reveal", label: t("revealDownload"), icon: <Folder size={ICON_SIZE.sm} /> },
				{ id: "download", label: t("downloadAgain"), icon: <Download size={ICON_SIZE.sm} /> },
			]}
			onSelect={(id) => void (id === "reveal" ? reveal() : download())}
			trigger={(props) => (
				<Button
					{...props}
					variant="ghost"
					size="sm"
					loading={busy}
					aria-label={t("downloadActions")}
					className="w-[var(--spacing-12)] gap-0 border border-[var(--color-border-subtle)] px-0! aria-expanded:bg-[var(--color-bg-hover)]"
				>
					<FileCheck size={ICON_SIZE.sm} aria-hidden="true" />
					<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
				</Button>
			)}
		/>
	);
}
