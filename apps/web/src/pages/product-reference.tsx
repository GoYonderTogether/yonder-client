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

function short(value: string, max: number) {
	const chars = Array.from(value.trim().replace(/\s+/gu, " "));
	return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

function pillIcon(id: string, target: ProductTarget) {
	if (target.message) return MessageSquareQuote;
	if (target.conversation) return History;
	if (id === "devices" || id === "device-add" || id === "system-permissions") return MonitorSmartphone;
	if (id === "timeline") return Clock3;
	if (id === "memory") return Notebook;
	if (id === "tasks") return SquareCheckBig;
	if (id === "bot-profile" || id === "profile") return UserRound;
	return Settings;
}

export function ProductReference({ href, label }: { href: string; label: string }) {
	const links = useContext(ProductLinkContext);
	const target = links?.resolve(href);
	const shortLabel = short(label, 15);
	if (!links || !target) {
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
			onClick={() => links.open(target)}
		>
			<Icon aria-hidden size={ICON_SIZE.sm} />
			{shortLabel}
		</button>
	);
}
