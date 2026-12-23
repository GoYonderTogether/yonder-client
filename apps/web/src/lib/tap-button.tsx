import { type ReactNode, type Touch, useRef } from "react";

function sameTap(start: Touch | null, point: Touch | undefined) {
	return (
		point !== undefined &&
		start?.identifier === point.identifier &&
		Math.hypot(point.clientX - start.clientX, point.clientY - start.clientY) <= 8
	);
}

export function TapButton({ children, onClick, title }: { children: ReactNode; onClick: () => void; title?: string }) {
	const tap = useRef<Touch | null>(null);
	return (
		<button
			type="button"
			title={title}
			aria-label={title}
			onClick={onClick}
			onTouchStart={({ touches }) => {
				tap.current = touches.length === 1 ? (touches[0] ?? null) : null;
			}}
			onTouchMove={({ touches }) => {
				if (touches.length !== 1 || !sameTap(tap.current, touches[0])) tap.current = null;
			}}
			onTouchCancel={() => {
				tap.current = null;
			}}
			onTouchEnd={(event) => {
				// A swipe or handle drag can suppress the next compatibility click. Consume the tap here
				// so a delayed click cannot land on the chat after the panel has closed.
				if (!event.cancelable) return;
				event.preventDefault();
				const start = tap.current;
				tap.current = null;
				const end = event.changedTouches[0];
				if (event.touches.length || !end || !sameTap(start, end)) return;
				if (event.currentTarget.contains(document.elementFromPoint(end.clientX, end.clientY))) onClick();
			}}
		>
			{children}
		</button>
	);
}
