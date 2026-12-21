import { type ReactNode, useContext } from "react";
import { ProductLinkContext, type WatchOrigin } from "../app/product-links.ts";

export function WatchSource({ origin, children }: { origin: WatchOrigin; children: ReactNode }) {
	const links = useContext(ProductLinkContext);
	return (
		<ProductLinkContext
			value={links && { ...links, open: (target, entry, source) => links.open(target, entry, source ?? origin) }}
		>
			{children}
		</ProductLinkContext>
	);
}
