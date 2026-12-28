import type { ReactNode } from "react";
import { recordLinks } from "./record-links.ts";

export function RecordInline({ text }: { text: string }) {
	const children: ReactNode[] = [];
	let previous = 0;
	for (const { start, end, href, label } of recordLinks(text)) {
		children.push(
			text.slice(previous, start),
			<a key={start} className="message-content-link" href={href} target="_blank" rel="noreferrer noopener">
				{label}
			</a>,
		);
		previous = end;
	}
	return (
		<>
			{children}
			{text.slice(previous)}
		</>
	);
}
