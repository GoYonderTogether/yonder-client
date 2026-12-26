import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./long-message-collapse.css";

const OVERFLOW_HYSTERESIS_PX = 48;

export function collapsedMaxHeight(viewportHeight: number, self: boolean): number {
	const height = viewportHeight > 0 ? viewportHeight : 800;
	if (self) return Math.round(Math.min(Math.max(height * 0.28, 180), 260));
	return Math.round(Math.min(Math.max(height * 0.5, 260), 520));
}

export function LongMessageCollapse({
	self,
	streaming,
	children,
}: {
	self: boolean;
	streaming: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const bodyRef = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [maxHeight, setMaxHeight] = useState(() =>
		collapsedMaxHeight(typeof window === "undefined" ? 800 : window.innerHeight, self),
	);
	const [overflows, setOverflows] = useState(false);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onResize = () => setMaxHeight(collapsedMaxHeight(window.innerHeight, self));
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, [self]);

	useLayoutEffect(() => {
		const el = bodyRef.current;
		if (!el || streaming) {
			setOverflows(false);
			return;
		}
		const measure = () => {
			setOverflows(el.scrollHeight > maxHeight + OVERFLOW_HYSTERESIS_PX);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [maxHeight, streaming]);

	const collapsed = overflows && !expanded;

	return (
		<>
			<div
				ref={bodyRef}
				className={`long-message-body${collapsed ? " is-collapsed" : ""}`}
				style={collapsed ? { maxHeight: `${maxHeight}px` } : undefined}
				data-long-message-collapsed={collapsed ? "true" : undefined}
			>
				{children}
			</div>
			{overflows ? (
				<div className="long-message-actions" data-long-message-control="">
					<button
						type="button"
						className="long-message-action"
						aria-expanded={expanded}
						onClick={() => setExpanded((current) => !current)}
					>
						{expanded ? (
							<>
								<ChevronUp size={ICON_SIZE.sm} aria-hidden="true" />
								<span>{t("chat.collapseMessage")}</span>
							</>
						) : (
							<>
								<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
								<span>{t("chat.expandMessage")}</span>
							</>
						)}
					</button>
				</div>
			) : null}
		</>
	);
}
