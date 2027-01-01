import { ICON_SIZE } from "@yonder/ui-tokens";
import { Folder } from "lucide-react";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { useAppNotice } from "../features/shared/notice.tsx";
import { checkPreviewImage } from "../lib/image-preview-download.ts";
import { invokeLocalFiles, useLocalFilesContext } from "../lib/local-files.ts";
import { downloadKey, readCopy } from "../preview/download-copy.ts";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";

type Target = { id: string } | { connectionId: string; path: string };
type Check = (reveal: boolean) => Promise<boolean>;

export function AttachmentFolder({ card, target }: { card: RefObject<HTMLElement | null>; target: Target }) {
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
	if (!active) return null;
	if ("path" in target) return <LocalFolder connectionId={target.connectionId} path={target.path} />;
	return <FolderButton id={target.id} />;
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

function FolderButton({ id, local }: { id?: string; local?: Check }) {
	const [reveal, setReveal] = useState<Check>();
	const t = usePreviewTranslation();
	const notify = useAppNotice();
	useEffect(() => {
		let generation = 0;
		function verify() {
			const current = ++generation;
			const copy = id && readCopy(downloadKey(id));
			const check = local ?? (copy ? (show: boolean) => checkPreviewImage(copy, show) : undefined);
			setReveal(undefined);
			if (check)
				void check(false)
					.then((exists) => {
						if (current === generation && exists) setReveal(() => check);
					})
					.catch(() => {});
		}
		verify();
		window.addEventListener("focus", verify);
		window.addEventListener("yonder:attachment-saved", verify);
		return () => {
			generation++;
			window.removeEventListener("focus", verify);
			window.removeEventListener("yonder:attachment-saved", verify);
		};
	}, [id, local]);
	if (!reveal) return null;
	const label = t("revealFolder");
	return (
		<button
			type="button"
			className="message-attachment-folder"
			title={label}
			aria-label={label}
			onClick={async (event) => {
				event.stopPropagation();
				if (await reveal(true).catch(() => false)) return;
				setReveal(undefined);
				notify({ key: "attachment-folder", text: t("revealFileFailed"), tone: "error" });
			}}
		>
			<Folder size={ICON_SIZE.sm} aria-hidden="true" />
		</button>
	);
}
