import { ICON_SIZE } from "@yonder/ui-tokens";
import {
	Clock3,
	Globe,
	History,
	MessageSquareQuote,
	MonitorSmartphone,
	Notebook,
	Settings,
	SquareCheckBig,
	UserRound,
} from "lucide-react";
import { useContext } from "react";
import { ProductLinkContext, type ProductTarget } from "../app/product-links.ts";
import {
	isRecordingTarget,
	isSiteRecordingLink,
	RecordingReference,
	shortReferenceLabel,
} from "./recording-reference.tsx";

function pillIcon(id: string, target: ProductTarget) {
	if ("message" in target && target.message) return MessageSquareQuote;
	if ("conversation" in target && target.conversation) return History;
	if (id === "devices" || id === "device-add" || id === "system-permissions") return MonitorSmartphone;
	if (id === "timeline") return Clock3;
	if (id === "memory") return Notebook;
	if (id === "tasks") return SquareCheckBig;
	if (id === "bot-profile" || id === "profile") return UserRound;
	return Settings;
}

export function ProductReference({ href, label, memoryEntry }: { href: string; label: string; memoryEntry?: string }) {
	const links = useContext(ProductLinkContext);
	if (isSiteRecordingLink(href)) return <RecordingReference href={href} label={label} wrap={false} />;
	const target = links?.resolve(href);
	const shortLabel = shortReferenceLabel(label, 15);
	if (!links || !target || isRecordingTarget(target)) {
		return (
			<a href={href} className="message-web-reference" title={`${label} · ${new URL(href).hostname}`}>
				<Globe aria-hidden size={ICON_SIZE.sm} />
				{shortLabel}
			</a>
		);
	}
	const Icon = pillIcon(new URL(href).pathname.slice(6), target);
	return (
		<button
			type="button"
			className="message-web-reference message-product-pill"
			title={label}
			onClick={() => (memoryEntry ? links.open(target, memoryEntry) : links.open(target))}
		>
			<Icon aria-hidden size={ICON_SIZE.sm} />
			{shortLabel}
		</button>
	);
}
