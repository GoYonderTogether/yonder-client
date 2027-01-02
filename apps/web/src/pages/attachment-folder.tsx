import { attachmentSourceKey, readChatCache } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Download, Folder, LoaderCircle } from "lucide-react";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { useAppNotice } from "../features/shared/notice.tsx";
import { checkChatSource } from "../lib/chat-file-picker.ts";
import { checkPreviewImage } from "../lib/image-preview-download.ts";
import { invokeLocalFiles, useLocalFilesContext } from "../lib/local-files.ts";
import { downloadKey, readCopy } from "../preview/download-copy.ts";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";
import type { useAttachmentTransfer } from "./attachment-transfer.ts";

type Target = { id: string } | { connectionId: string; path: string };
type Check = (reveal: boolean) => Promise<boolean>;

type CloudProps = {
	owner?: string | undefined;
	transfer?: ReturnType<typeof useAttachmentTransfer>;
	expired?: boolean;
	onMissing?: (missing: boolean) => void;
};
export function AttachmentFolder({
	card,
	target,
	...props
}: { card: RefObject<HTMLElement | null>; target: Target } & CloudProps) {
	const t = usePreviewTranslation();
	const [active, setActive] = useState(false);
	useEffect(() => {
		const tile = card.current;
		if (!tile) return;
		const enter = () => setActive(true);
		const leave = (event: MouseEvent | FocusEvent) => {
			if (event.relatedTarget instanceof Node && tile.contains(event.relatedTarget)) return;
			setActive(event.type === "mouseleave" ? tile.matches(":has(:focus-visible)") : tile.matches(":hover"));
		};
		tile.addEventListener("mouseenter", enter);
		tile.addEventListener("mouseleave", leave);
		tile.addEventListener("focusin", enter);
		tile.addEventListener("focusout", leave);
		return () => {
			tile.removeEventListener("mouseenter", enter);
			tile.removeEventListener("mouseleave", leave);
			tile.removeEventListener("focusin", enter);
			tile.removeEventListener("focusout", leave);
		};
	}, [card]);
	const progress = props.transfer?.progress;
	if (progress !== undefined)
		return (
			<span
				className="message-attachment-folder"
				role="progressbar"
				aria-label={t("downloading")}
				aria-valuenow={progress || undefined}
				title={progress ? `${progress}%` : t("downloading")}
			>
				{progress ? (
					<span
						className="attachment-progress-ring"
						style={{ background: `conic-gradient(currentColor ${progress}%, var(--color-border-subtle) 0)` }}
					/>
				) : (
					<LoaderCircle className="animate-spin" size={ICON_SIZE.sm} />
				)}
			</span>
		);
	if (!active) return null;
	if ("path" in target) return <LocalFolder connectionId={target.connectionId} path={target.path} />;
	return <FolderButton id={target.id} {...props} />;
}

function LocalFolder({ connectionId, path }: { connectionId: string; path: string }) {
	const context = useLocalFilesContext();
	const check = useMemo(
		() =>
			context
				? (reveal: boolean) =>
						invokeLocalFiles<boolean>("check_local_chat_copy", { context, connectionId, path, reveal })
				: undefined,
		[context, connectionId, path],
	);
	return check ? <FolderButton local={check} /> : null;
}

function FolderButton({ id, local, owner, transfer, expired, onMissing }: { id?: string; local?: Check } & CloudProps) {
	const [checked, setChecked] = useState<{ reveal?: Check; missing?: boolean }>();
	const t = usePreviewTranslation();
	const notify = useAppNotice();
	useEffect(() => {
		let generation = 0;
		async function verify() {
			const current = ++generation;
			const copy = id && readCopy(downloadKey(id));
			const checks: Check[] = [];
			if (local) checks.push(local);
			if (copy) checks.push((show) => checkPreviewImage(copy, show));
			if (id && owner) {
				const token = await readChatCache<string>(attachmentSourceKey(owner, id)).catch(() => undefined);
				if (token) checks.push((show) => checkChatSource(token, show));
			}
			for (const check of checks) {
				if (await check(false).catch(() => false)) {
					if (current === generation) {
						setChecked({ reveal: check });
						onMissing?.(false);
					}
					return;
				}
			}
			if (current === generation) {
				const missing = checks.length > 0;
				setChecked({ missing });
				onMissing?.(missing);
			}
		}
		void verify();
		window.addEventListener("focus", verify);
		window.addEventListener("yonder:attachment-saved", verify);
		return () => {
			generation++;
			window.removeEventListener("focus", verify);
			window.removeEventListener("yonder:attachment-saved", verify);
		};
	}, [id, owner, local, onMissing]);
	if (!checked) return null;
	const { reveal, missing } = checked;
	if (!reveal && (!transfer || expired)) return null;
	const label = t(reveal ? "revealFolder" : missing ? "downloadAgain" : "download");
	const Icon = reveal ? Folder : Download;
	return (
		<button
			type="button"
			className="message-attachment-folder"
			title={label}
			aria-label={label}
			onClick={async (event) => {
				event.stopPropagation();
				if (!reveal) {
					await transfer?.download();
					return;
				}
				if (await reveal(true).catch(() => false)) return;
				setChecked({ missing: true });
				onMissing?.(true);
				notify({ key: "attachment-folder", text: t("revealFileFailed"), tone: "error" });
			}}
		>
			<Icon size={ICON_SIZE.sm} aria-hidden="true" />
		</button>
	);
}
