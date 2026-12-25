import { cn } from "@yonder/ui-components";
import { useEffect, useRef, useState } from "react";
import "./status-text.css";

const EXIT_MS = 640;

/**
 * Crossfades changing status text with a soft blur dissolve while keeping a single live DOM text node.
 * The exiting label is painted via CSS ::before so textContent and screen readers never double up.
 */
export function StatusText({
	text,
	className,
	textClassName,
	wrap = false,
}: {
	text: string;
	className?: string;
	textClassName?: string;
	wrap?: boolean;
}) {
	const previousText = useRef(text);
	const [transition, setTransition] = useState<{ prev: string | null; tick: number }>({
		prev: null,
		tick: 0,
	});

	useEffect(() => {
		const prev = previousText.current;
		if (prev === text) return;
		previousText.current = text;
		setTransition((current) => ({ prev: prev || null, tick: current.tick + 1 }));
		const timer = setTimeout(() => {
			setTransition((current) => (current.prev === null ? current : { ...current, prev: null }));
		}, EXIT_MS);
		return () => clearTimeout(timer);
	}, [text]);

	return (
		<span
			className={cn("status-text", className)}
			data-prev={transition.prev ?? undefined}
			data-wrap={wrap ? "true" : undefined}
		>
			<span
				key={transition.tick}
				className={cn("status-text-current", transition.tick > 0 && "status-text-in", textClassName)}
			>
				{text}
			</span>
		</span>
	);
}
