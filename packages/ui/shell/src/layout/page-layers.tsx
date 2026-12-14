import { AnimatePresence, useIsPresent } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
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

/** A keyed page keeps its scroll position and draft when the next one covers it. */
export function PageLayers({
	pages,
	initial = false,
	active = true,
	...panel
}: StackProps & { pages: readonly Layer[] }) {
	const mounted = useRef(initial);
	const present = useIsPresent();
	useEffect(() => {
		mounted.current = true;
	}, []);
	return (
		<AnimatePresence>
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
					<GesturePanel
						{...panel}
						key={page.key}
						open
						initial={mounted.current && top}
						active={enabled}
						layerKey={page.key}
						label={page.title ?? ""}
					>
						{page.content}
					</GesturePanel>
				);
			})}
		</AnimatePresence>
	);
}
