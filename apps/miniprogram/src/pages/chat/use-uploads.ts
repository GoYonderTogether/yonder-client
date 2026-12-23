import Taro from "@tarojs/taro";
import { ATTACHMENT_MAX_BYTES, formatStorageBytes } from "@yonder/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalChatFile } from "../../lib/chat-outbox";
import { currentLocale, t } from "../../lib/i18n";
import { fitLocalImage } from "../../lib/local-image";
import { bindProductAction } from "../../lib/product-events";
import { api, chatOutbox, newNonce } from "../../lib/runtime";

export function useChatUploads(ownerId: string | undefined, conversationId: string) {
	const scope = `${ownerId ?? ""}:${conversationId}`;
	const currentScope = useRef(scope);
	const renderScope = useRef(scope);
	renderScope.current = scope;
	const active = useRef(true);
	const values = useRef<LocalChatFile[]>([]);
	const [uploads, setUploads] = useState<LocalChatFile[]>([]);
	const [error, setError] = useState("");
	const [storage, setStorage] = useState<{ scope: string; maxBytes: number }>();
	const quota = storage?.scope === scope ? storage : undefined;
	const quotaRequest = useRef<{ scope: string }>();
	const refreshQuota = useCallback(async () => {
		if (!ownerId || !conversationId) return;
		const request = { scope };
		quotaRequest.current = request;
		try {
			const { maxAttachmentBytes } = await api.getStorageQuota();
			if (active.current && renderScope.current === scope && quotaRequest.current === request) {
				setStorage({
					scope,
					maxBytes: Math.min(ATTACHMENT_MAX_BYTES, maxAttachmentBytes),
				});
			}
		} catch {
			// Keep selecting files offline and before the quota endpoint is rolled out.
		}
	}, [conversationId, ownerId, scope]);
	const change = (next: LocalChatFile[]) => {
		if (currentScope.current !== renderScope.current) return;
		values.current = next;
		setUploads(next);
	};
	useEffect(() => {
		active.current = true;
		currentScope.current = scope;
		values.current = [];
		setUploads([]);
		setError("");
		return () => {
			active.current = false;
			quotaRequest.current = undefined;
		};
	}, [scope]);
	useEffect(() => {
		if (!ownerId) return;
		return chatOutbox.subscribe((_key, { message }) => {
			if (
				quotaRequest.current?.scope === scope &&
				message.senderId === ownerId &&
				!message.pending &&
				message.attachments.length
			) {
				void refreshQuota();
			}
		});
	}, [ownerId, refreshQuota, scope]);
	const add = async (kind: "image" | "file") => {
		const expected = currentScope.current;
		const remaining = 10 - values.current.length;
		if (!remaining || !ownerId || !conversationId) return;
		setError("");
		if (quotaRequest.current?.scope !== scope) void refreshQuota();
		const maxBytes = quota?.maxBytes ?? ATTACHMENT_MAX_BYTES;
		const photo = kind === "image" ? bindProductAction("photo_choose") : undefined;
		photo?.("started");
		try {
			const files =
				kind === "image"
					? (
							await Taro.chooseMedia({
								count: Math.min(9, remaining),
								mediaType: ["image"],
								sourceType: ["album", "camera"],
							})
						).tempFiles.map((file) => ({
							path: file.tempFilePath,
							name: file.originalFileObj?.name || file.tempFilePath.split("/").at(-1) || t("图片", "Image"),
							size: file.size,
						}))
					: (await Taro.chooseMessageFile({ count: remaining, type: "all" })).tempFiles.map((file) => ({
							path: file.path,
							name: file.name,
							size: file.size,
						}));
			const current = () => active.current && expected === currentScope.current && expected === renderScope.current;
			if (!current()) return;
			if (kind === "image") {
				for (const file of files) {
					if (file.size <= maxBytes) continue;
					const fitted = await fitLocalImage(file, maxBytes, 2048);
					if (!current()) return;
					file.path = fitted.path;
					file.size = fitted.size ?? file.size;
				}
			}
			const accepted = files.filter((file) => file.size <= maxBytes).slice(0, 10 - values.current.length);
			if (accepted.length !== files.length) {
				const size = formatStorageBytes(maxBytes, currentLocale());
				setError(t(`最多选择 10 个文件，每个不超过 ${size}`, `Choose up to 10 files, each no larger than ${size}`));
			}
			const additions: LocalChatFile[] = accepted.map((file) => ({ ...file, key: newNonce(), kind }));
			change([...values.current, ...additions]);
			photo?.(additions.length ? "success" : "failed");
		} catch (e) {
			photo?.((e as { errMsg?: string })?.errMsg?.includes("cancel") ? "cancelled" : "failed");
			if (
				!(e as { errMsg?: string })?.errMsg?.includes("cancel") &&
				active.current &&
				expected === currentScope.current &&
				expected === renderScope.current
			)
				setError(t("选择文件失败，请重试", "Could not select files. Try again."));
		}
	};
	const removeUpload = (key: string) => {
		change(values.current.filter((item) => item.key !== key));
	};
	return {
		uploads: currentScope.current === scope ? uploads : [],
		error: currentScope.current === scope ? error : "",
		refreshQuota,
		addImages: () => add("image"),
		addFiles: () => add("file"),
		removeUpload,
		clearSentUploads: (keys: string[]) => {
			const sent = new Set(keys);
			change(values.current.filter((item) => !sent.has(item.key)));
		},
	};
}
