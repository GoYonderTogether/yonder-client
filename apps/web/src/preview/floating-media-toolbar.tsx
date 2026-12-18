import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

/** Collapsible floating capsule for media and document controls so the top bar stays single-row. */
export function FloatingMediaToolbar({
	summary,
	label,
	collapseLabel,
	children,
}: {
	summary?: ReactNode;
	label: string;
	collapseLabel: string;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const container = useRef<HTMLDivElement>(null);
	const toggle = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!container.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
			requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [open]);

	return (
		<div ref={container} className="attachment-reader-toolbar" data-expanded={open ? "true" : "false"}>
			{open ? (
				<>
					{children}
					<button
						type="button"
						className="attachment-toolbar-collapse"
						aria-label={collapseLabel}
						title={collapseLabel}
						onClick={() => {
							setOpen(false);
							requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
						}}
					>
						<ChevronDown size={18} strokeWidth={1.6} aria-hidden="true" />
					</button>
				</>
			) : (
				<button
					ref={toggle}
					type="button"
					data-media-toolbar-toggle
					className="attachment-toolbar-trigger"
					aria-expanded={false}
					aria-label={label}
					title={label}
					onClick={() => setOpen(true)}
				>
					<SlidersHorizontal size={16} strokeWidth={1.6} aria-hidden="true" />
					{summary}
				</button>
			)}
		</div>
	);
}
