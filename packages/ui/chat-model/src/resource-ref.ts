import type { Attachment, ResourceRef, ResourceSelection, ResourceSourceKind } from "@yonder/protocol";
import { deviceFileName, deviceFileScheme, linkedDeviceFileReference } from "./device-file-reference.ts";

export interface MessageResourceItem {
	ref: ResourceRef;
	displayName: string;
	sourceLabel: string;
	versionMode: "pinned" | "latest";
	selectionLabel?: string;
	legacyOrigin?: "attachment" | "device_link";
	unverifiedLegacyReference?: boolean;
}

const RESOURCE_SOURCE_LABELS: Record<ResourceSourceKind, string> = {
	chat_attachment: "聊天附件",
	device_file: "电脑文件",
	workspace_file: "工作区",
	recording: "录音",
	photo: "照片",
	memory: "记忆",
	external: "外部资料",
};

const MARKDOWN_DEVICE_LINK = new RegExp(`\\[([^\\]]*)\\]\\((${deviceFileScheme}[^)\\s]+)\\)`, "g");

function formatMmSs(ms: number): string {
	const totalSeconds = Math.max(0, Math.floor(ms / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatResourceSelectionLabel(selection: ResourceSelection | undefined): string | undefined {
	if (!selection) return undefined;
	switch (selection.kind) {
		case "page":
			return selection.pages.length > 0 ? `第 ${selection.pages.join(", ")} 页` : undefined;
		case "time_range":
			return `${formatMmSs(selection.startMs)}–${formatMmSs(selection.endMs)}`;
		case "sheet_range":
			return `${selection.sheet}!${selection.range}`;
		case "text_range":
			return `字符 ${selection.offset}–${selection.offset + selection.length}`;
	}
}

function resourceKey(ref: Pick<ResourceRef, "source" | "id">): string {
	return `${ref.source}:${ref.id}`;
}

function itemFromResourceRef(ref: ResourceRef): MessageResourceItem {
	const selectionLabel = formatResourceSelectionLabel(ref.selection);
	return {
		ref,
		displayName: ref.name?.trim() || ref.id,
		sourceLabel: ref.originLabel?.trim() || RESOURCE_SOURCE_LABELS[ref.source],
		versionMode: ref.version.mode,
		...(selectionLabel ? { selectionLabel } : {}),
	};
}

export function resourceFromAttachment(attachment: Attachment): MessageResourceItem {
	const ref: ResourceRef = {
		id: attachment.id,
		source: "chat_attachment",
		version: { mode: "pinned", versionId: attachment.id },
		name: attachment.name,
		mimeType: attachment.mimeType,
		size: attachment.size,
	};
	return {
		ref,
		displayName: attachment.name,
		sourceLabel: RESOURCE_SOURCE_LABELS.chat_attachment,
		versionMode: "pinned",
		legacyOrigin: "attachment",
	};
}

function legacyDeviceLinkItems(body: string): MessageResourceItem[] {
	const items: MessageResourceItem[] = [];
	for (const match of body.matchAll(MARKDOWN_DEVICE_LINK)) {
		const rawLabel = match[1]?.trim() ?? "";
		const target = match[2] ?? "";
		const reference = linkedDeviceFileReference(target);
		if (!reference) continue;
		const id = reference.connectionId ? `${reference.connectionId}:${reference.path}` : reference.path;
		const name = rawLabel || deviceFileName(reference.path);
		const ref: ResourceRef = {
			id,
			source: "device_file",
			version: { mode: "latest" },
			name,
		};
		items.push({
			ref,
			displayName: name,
			sourceLabel: RESOURCE_SOURCE_LABELS.device_file,
			versionMode: "latest",
			legacyOrigin: "device_link",
			unverifiedLegacyReference: true,
		});
	}
	return items;
}

export function normalizeMessageResources(input: {
	resources?: readonly ResourceRef[];
	attachments?: readonly Attachment[];
	body?: string | null;
}): MessageResourceItem[] {
	const result: MessageResourceItem[] = [];
	const seen = new Set<string>();

	const push = (item: MessageResourceItem) => {
		const key = resourceKey(item.ref);
		if (seen.has(key)) return;
		seen.add(key);
		result.push(item);
	};

	for (const ref of input.resources ?? []) {
		push(itemFromResourceRef(ref));
	}

	for (const attachment of input.attachments ?? []) {
		push(resourceFromAttachment(attachment));
	}

	if (input.body) {
		for (const item of legacyDeviceLinkItems(input.body)) {
			push(item);
		}
	}

	return result;
}
