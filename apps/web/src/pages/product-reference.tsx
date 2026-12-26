import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useContext } from "react";
import { ProductLinkContext } from "../app/product-links.ts";
import {
	isRecordingTarget,
	isSiteRecordingLink,
	RecordingReference,
	ReferenceButton,
	shortReferenceLabel,
} from "./recording-reference.tsx";
import { sourceReference } from "./source-reference.tsx";

export function ProductReference({ href, label, memoryEntry }: { href: string; label: string; memoryEntry?: string }) {
	const links = useContext(ProductLinkContext);
	const source = sourceReference(href, label);
	if (source) return source;
	if (!/^https?:\/\//iu.test(href) || !URL.canParse(href)) return <span>{label}</span>;
	const url = new URL(href);
	if (url.username || url.password) return <span>{label}</span>;
	if (isSiteRecordingLink(href)) return <RecordingReference href={href} label={label} wrap={false} />;
	const target = links?.resolve(href);
	const shortLabel = shortReferenceLabel(label, 15);
	if (!links || !target || isRecordingTarget(target)) {
		return (
			<a href={href} className="message-web-reference" title={`${label} · ${url.hostname}`}>
				<Globe aria-hidden size={ICON_SIZE.sm} />
				{shortLabel}
			</a>
		);
	}
	return (
		<ReferenceButton
			href={href}
			label={label}
			canPreview={Boolean(target.message)}
			onOpen={() => (memoryEntry ? links.open(target, memoryEntry) : links.open(target))}
		/>
	);
}
