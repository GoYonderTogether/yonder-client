import type { ReactNode } from "react";
import { PersonLinkedText } from "../person-linked-text.tsx";
import { recordLinks } from "./record-links.ts";

export function RecordInline({ text }: { text: string }) {
	const children: ReactNode[] = [];
	let previous = 0;
	for (const { start, end, href, label } of recordLinks(text)) {
		const segment = text.slice(previous, start);
		if (segment) children.push(<PersonLinkedText key={`t-${previous}`} text={segment} />);
		children.push(
			<a key={start} className="message-content-link" href={href} target="_blank" rel="noreferrer noopener">
				{label}
			</a>,
		);
		previous = end;
	}
	const tail = text.slice(previous);
	return (
		<>
			{children}
			{tail ? <PersonLinkedText text={tail} /> : null}
		</>
	);
}
