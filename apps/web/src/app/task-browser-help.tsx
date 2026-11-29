// Adapted from Tencent BrowserSkill ext-v0.4.2 HelpRequestOverlay.tsx (MIT).
// Attribution and license: /licenses/BrowserSkill.txt
import { Button, IconButton, Logo, TextInput } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown } from "lucide-react";
import { type PointerEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TaskBrowserSession } from "../lib/task-browser.ts";
import "./task-browser-help.css";

export type HelpClip = { top: number; bottom: number };
export type HelpAnswer = "approve" | "decline" | "return";
type Request = NonNullable<TaskBrowserSession["handoff"]>;
type Point = { x: number; y: number };
const MARGIN = 16;

function clamp(value: number, limit: number) {
	return Math.max(MARGIN, Math.min(Math.max(MARGIN, limit - MARGIN), value));
}

export function TaskBrowserHelp({
	request,
	stage,
	working,
	onClip,
	onAnswer,
}: {
	request: Request;
	stage: RefObject<HTMLDivElement | null>;
	working: boolean;
	onClip: (clip: HelpClip | undefined) => void;
	onAnswer: (answer: HelpAnswer, note?: string) => void;
}) {
	const { t } = useTranslation();
	const [note, setNote] = useState("");
	const [collapsed, setCollapsed] = useState(false);
	const [position, setPosition] = useState<Point>();
	const [dragging, setDragging] = useState(false);
	const panel = useRef<HTMLElement>(null);
	const drag = useRef<{ pointer: number; start: Point; origin: Point } | undefined>(undefined);
	const measure = useCallback(() => {
		const bounds = panel.current?.getBoundingClientRect();
		const area = stage.current?.getBoundingClientRect();
		if (!bounds || !area || area.height === 0) return;
		const above = Math.max(0, Math.floor(bounds.top - area.top - MARGIN));
		const below = Math.max(0, Math.floor(area.bottom - bounds.bottom - MARGIN));
		// One rectangular native child can occupy either side of the trusted card.
		onClip(
			above >= below
				? { top: 0, bottom: Math.ceil(area.height - above) }
				: { top: Math.ceil(area.height - below), bottom: 0 },
		);
	}, [onClip, stage]);

	useLayoutEffect(measure);
	useEffect(() => {
		if (!panel.current || !stage.current) return;
		const resize = new ResizeObserver(() => {
			const area = stage.current?.getBoundingClientRect();
			const bounds = panel.current?.getBoundingClientRect();
			if (area && bounds) {
				setPosition((current) => {
					if (!current) return current;
					const x = clamp(current.x, area.width - bounds.width);
					const y = clamp(current.y, area.height - bounds.height);
					return x === current.x && y === current.y ? current : { x, y };
				});
			}
			measure();
		});
		resize.observe(panel.current);
		resize.observe(stage.current);
		return () => {
			resize.disconnect();
			onClip(undefined);
		};
	}, [measure, onClip, stage]);

	function startDrag(event: PointerEvent<HTMLDivElement>) {
		const bounds = panel.current?.getBoundingClientRect();
		const area = stage.current?.getBoundingClientRect();
		if (event.button !== 0 || !bounds || !area) return;
		drag.current = {
			pointer: event.pointerId,
			start: { x: event.clientX, y: event.clientY },
			origin: { x: bounds.left - area.left, y: bounds.top - area.top },
		};
		event.currentTarget.setPointerCapture(event.pointerId);
		setDragging(true);
		event.preventDefault();
	}

	function moveDrag(event: PointerEvent<HTMLDivElement>) {
		const current = drag.current;
		const area = stage.current?.getBoundingClientRect();
		const bounds = panel.current?.getBoundingClientRect();
		if (!current || current.pointer !== event.pointerId || !area || !bounds) return;
		setPosition({
			x: clamp(current.origin.x + event.clientX - current.start.x, area.width - bounds.width),
			y: clamp(current.origin.y + event.clientY - current.start.y, area.height - bounds.height),
		});
	}

	function finishDrag() {
		drag.current = undefined;
		setDragging(false);
	}

	const requested = request.status === "requested";
	const actions = (
		<div className="task-browser-help-actions">
			{requested ? (
				<Button size="sm" variant="secondary" disabled={working} onClick={() => onAnswer("decline")}>
					{t("nav.browserHelpCancel")}
				</Button>
			) : null}
			<Button
				size="sm"
				variant="primary"
				disabled={working}
				onClick={() => onAnswer(requested ? "approve" : "return", requested ? undefined : note.trim() || undefined)}
			>
				{t(requested ? "nav.takeOverBrowser" : "nav.browserHelpContinue")}
			</Button>
		</div>
	);
	const title = t("nav.browserHelpTitle");
	return (
		<section
			ref={panel}
			className="task-browser-help"
			data-task-browser-help
			data-collapsed={collapsed || undefined}
			data-dragging={dragging || undefined}
			data-dragged={position !== undefined || undefined}
			aria-label={title}
			style={position ? { top: position.y, left: position.x } : undefined}
		>
			<div
				className="task-browser-help-drag-strip"
				data-task-browser-help-drag
				role="img"
				aria-label={t("nav.browserHelpDrag")}
				onPointerDown={startDrag}
				onPointerMove={moveDrag}
				onPointerUp={finishDrag}
				onPointerCancel={finishDrag}
				onLostPointerCapture={finishDrag}
			>
				<span aria-hidden="true" />
			</div>
			<div className="task-browser-help-header">
				<Logo size={ICON_SIZE.md} />
				<span className="task-browser-help-title">{title}</span>
				<IconButton
					size="sm"
					aria-expanded={!collapsed}
					aria-label={t(collapsed ? "nav.browserHelpExpand" : "nav.browserHelpCollapse")}
					onClick={() => setCollapsed((value) => !value)}
				>
					<ChevronDown size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
			</div>
			{collapsed ? (
				actions
			) : (
				<div className="task-browser-help-body">
					<p>{request.reason}</p>
					{!requested ? (
						<TextInput
							fieldSize="sm"
							aria-label={t("nav.browserHelpNoteLabel")}
							placeholder={t("nav.browserHelpNotePlaceholder")}
							maxLength={500}
							value={note}
							onChange={(event) => setNote(event.currentTarget.value)}
						/>
					) : null}
					{actions}
				</div>
			)}
		</section>
	);
}
