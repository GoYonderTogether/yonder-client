import {
	type ButtonHTMLAttributes,
	cloneElement,
	type MouseEvent,
	type PointerEvent,
	type ReactElement,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { cn } from "../cn.ts";
import { type RowAction, RowContextMenu } from "./row-context-menu.tsx";

export type { RowAction };

interface RowActionItemProps {
	endAction?: ReactNode;
	actions?: readonly RowAction[] | undefined;
	className?: string | undefined;
	children: ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>;
}

const HOLD_MS = 450;
const MOVE_SLOP = 8;

interface RowGesture {
	id: number;
	x: number;
	y: number;
	mode: "pending" | "cancelled" | "hold";
}

export function RowActionItem({ actions, className, children, endAction }: RowActionItemProps) {
	if (!actions?.length)
		return (
			<li className={className}>
				{children}
				{endAction}
			</li>
		);
	return (
		<MenuRow endAction={endAction} actions={actions} className={className}>
			{children}
		</MenuRow>
	);
}

function MenuRow({ actions, children, className, endAction }: RowActionItemProps & { actions: readonly RowAction[] }) {
	const row = useRef<HTMLLIElement>(null);
	const id = useId();
	const rowId = children.props.id ?? `${id}-row`;
	const menuId = `${id}-menu`;
	const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
	const dismissMenu = useCallback(() => setMenuPoint(null), []);
	const hold = useRef<number>(undefined);
	const suppressClick = useRef(false);
	const gesture = useRef<RowGesture | null>(null);

	useEffect(() => () => window.clearTimeout(hold.current), []);

	function showMenu(x: number, y: number) {
		setMenuPoint({ x, y });
	}

	function beginHold(start: RowGesture, x = start.x, y = start.y) {
		start.mode = "hold";
		suppressClick.current = true;
		showMenu(x, y);
	}

	function finish(event: PointerEvent, cancelled: boolean) {
		const start = gesture.current;
		if (!start || start.id !== event.pointerId) return;
		gesture.current = null;
		window.clearTimeout(hold.current);
		suppressClick.current = cancelled || start.mode !== "pending";
	}

	function focusRow() {
		row.current?.querySelector("button")?.focus({ preventScroll: true });
	}

	function selectAction(event: MouseEvent<HTMLButtonElement>, action: RowAction) {
		if (consumeGestureClick(event) || gesture.current) return;
		focusRow();
		dismissMenu();
		action.onSelect();
	}

	function allowActionClick() {
		if (!gesture.current) suppressClick.current = false;
	}

	// The release click can land on the row or a menu item opened under the original press.
	function consumeGestureClick(event: MouseEvent<HTMLButtonElement>) {
		if (event.detail === 0 || !suppressClick.current) return false;
		suppressClick.current = false;
		event.preventDefault();
		event.stopPropagation();
		return true;
	}

	return (
		<li
			ref={row}
			className={cn("touch-pan-y touch-pinch-zoom select-none [-webkit-touch-callout:none]", className)}
			onPointerUp={(event) => finish(event, event.defaultPrevented)}
			onPointerCancel={(event) => finish(event, true)}
		>
			{cloneElement(children, {
				id: rowId,
				"aria-controls": menuPoint ? menuId : undefined,
				"aria-expanded": menuPoint !== null,
				"aria-haspopup": "menu",
				"aria-keyshortcuts": "Shift+F10 ContextMenu",
				onPointerDown(event) {
					children.props.onPointerDown?.(event);
					if (event.defaultPrevented || event.button !== 0 || !event.isPrimary) return;
					suppressClick.current = false;
					const start: RowGesture = {
						id: event.pointerId,
						x: event.clientX,
						y: event.clientY,
						mode: "pending",
					};
					gesture.current = start;
					window.clearTimeout(hold.current);
					hold.current = window.setTimeout(() => {
						if (gesture.current === start && start.mode === "pending") beginHold(start);
					}, HOLD_MS);
				},
				onPointerMove(event) {
					children.props.onPointerMove?.(event);
					const start = gesture.current;
					if (!start || start.id !== event.pointerId || start.mode !== "pending") return;
					if (Math.hypot(start.x - event.clientX, start.y - event.clientY) < MOVE_SLOP) return;
					window.clearTimeout(hold.current);
					start.mode = "cancelled";
					suppressClick.current = true;
				},
				onLostPointerCapture(event) {
					children.props.onLostPointerCapture?.(event);
					if (event.target === event.currentTarget) finish(event, true);
				},
				onContextMenu(event) {
					children.props.onContextMenu?.(event);
					if (event.defaultPrevented) return;
					event.preventDefault();
					const start = gesture.current;
					if (start?.mode === "pending") beginHold(start, event.clientX, event.clientY);
					else if (!start) showMenu(event.clientX, event.clientY);
				},
				onMouseDown(event) {
					children.props.onMouseDown?.(event);
					// A touch release can deliver a mouse event that would focus the row and dismiss the menu.
					if (menuPoint && suppressClick.current) event.preventDefault();
				},
				onClick(event) {
					if (consumeGestureClick(event)) return;
					children.props.onClick?.(event);
				},
				onKeyDown(event) {
					children.props.onKeyDown?.(event);
					if (event.defaultPrevented) return;
					if (event.key === "Escape" && menuPoint) {
						event.preventDefault();
						dismissMenu();
					} else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
						event.preventDefault();
						const rect = event.currentTarget.getBoundingClientRect();
						showMenu(rect.left, rect.bottom);
					}
				},
			})}
			{endAction}
			{menuPoint ? (
				<RowContextMenu
					id={menuId}
					labelledBy={rowId}
					point={menuPoint}
					actions={actions}
					onDismiss={dismissMenu}
					onEscape={() => {
						focusRow();
						dismissMenu();
					}}
					onPointerDown={allowActionClick}
					onSelect={selectAction}
				/>
			) : null}
		</li>
	);
}
