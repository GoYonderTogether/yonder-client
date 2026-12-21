import { AnimatePresence, useIsPresent, usePresenceData } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { GesturePanel, type GesturePanelProps } from "../navigation/gesture-panel.tsx";

interface Layer {
	key: string;
	content: ReactNode;
	title?: string;
	/** The host already slides the first page. */
	base?: boolean;
}

type StackProps = Pick<
	GesturePanelProps,
	"onBack" | "priority" | "className" | "role" | "modal" | "recedeBackground" | "active" | "initial" | "activeKey"
>;

// AnimatePresence retains the departing page's props. Its destination arrives through custom.
function StackPanel({ stack, ...props }: GesturePanelProps & { stack: readonly Layer[] }) {
	const present = useIsPresent();
	const destination: string | null | undefined = usePresenceData();
	const replaced = !present && destination != null && !stack.some((page) => page.key === destination);
	return <GesturePanel {...props} stationary={props.stationary || replaced} />;
}

/** A keyed page keeps its scroll position and draft when the next one covers it. */
export function PageLayers({
	pages,
	initial = false,
	transition = "slide",
	active = true,
	...panel
}: StackProps & { pages: readonly Layer[]; transition?: "slide" | "hierarchy" | "instant" }) {
	const previous = useRef<string | null | undefined>(initial ? null : undefined);
	const present = useIsPresent();
	const destination = pages.at(-1)?.key ?? null;
	const from = previous.current;
	const entering =
		from !== undefined &&
		(transition === "slide" ||
			(transition === "hierarchy" &&
				(from === null || pages.some((page) => page.key === from && from !== destination))));
	useLayoutEffect(() => {
		previous.current = destination;
	}, [destination]);
	return (
		<AnimatePresence custom={transition === "hierarchy" ? destination : undefined}>
			{pages.map((page, index) => {
				const top = index === pages.length - 1;
				const enabled = present && active && top;
				return page.base ? (
					<div
						key={page.key}
						inert={!enabled}
						aria-hidden={!enabled || undefined}
						className="flex min-h-0 flex-1 flex-col"
					>
						{page.content}
					</div>
				) : (
					<StackPanel
						stack={pages}
						stationary={transition === "instant"}
						{...panel}
						key={page.key}
						open
						initial={entering && top}
						active={enabled}
						layerKey={page.key}
						label={page.title ?? ""}
					>
						{page.content}
					</StackPanel>
				);
			})}
		</AnimatePresence>
	);
}
