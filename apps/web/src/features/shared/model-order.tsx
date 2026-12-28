import { Button, cn, Disclosure, IconButton, ListGroup, ListRow, ListValue } from "@yonder/ui-components";
import { GripVertical, Plus, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceText } from "./device-reference.tsx";
import { type ModelOption, modelChoicePresentation, modelOptions } from "./model-choice.tsx";

interface Drag {
	pointer: number;
	index: number;
	startY: number;
	centers: number[];
	over: number;
}

export function AdvancedModelsRow({ expanded, toggle }: { expanded: boolean; toggle: () => void }) {
	const { t } = useTranslation();
	return <Disclosure variant="list" label={t("models.advanced")} expanded={expanded} onToggle={toggle} />;
}

/** An ordered model list and the remaining catalog. Only committed moves reach the server. */
export function ModelOrderList({
	choices,
	order: stored,
	fallbackId: baseline,
	onChange,
	onDragStep,
	onAddLocal,
	allowDevice = true,
	keepOne = false,
	busy = false,
	inherited,
	hint,
	resetLabel,
	footer,
}: {
	choices: readonly ModelOption[];
	order: readonly string[];
	fallbackId?: string | undefined;
	onChange: (order: string[]) => Promise<unknown>;
	onDragStep?: () => void;
	onAddLocal?: ((id: string) => void) | undefined;
	allowDevice?: boolean;
	keepOne?: boolean;
	busy?: boolean;
	inherited?: { title: string; name?: string | undefined } | undefined;
	hint?: string | undefined;
	resetLabel?: string | undefined;
	footer?: ReactNode;
}) {
	const { t } = useTranslation();
	const instance = useId();
	const catalog = new Map(choices.map((choice) => [choice.id, choice]));
	// Legacy chains can contain multiple platform IDs. Keep the first when editing the single automatic option.
	const official = stored.find((id) => catalog.get(id)?.source === "platform");
	const selected = stored.filter((id) => catalog.get(id)?.source !== "platform" || id === official);
	const fallbackId = baseline && catalog.get(baseline)?.source === "platform" ? (official ?? baseline) : baseline;
	const order =
		fallbackId && !selected.includes(fallbackId) && (!inherited || selected.length)
			? [...selected, fallbackId]
			: selected;
	const ordered = new Set(order);
	const first = selected[0];
	const add = (id: string) =>
		fallbackId && order.at(-1) === fallbackId ? [...order.slice(0, -1), id, fallbackId] : [...order, id];
	const remaining = modelOptions(choices, order).filter((choice) => !ordered.has(choice.id));
	const drag = useRef<Drag | null>(null);
	const saving = useRef(false);
	const [preview, setPreview] = useState<{ index: number; over: number; offset: number } | null>(null);
	const pendingFocus = useRef<{ id: string; catalog: boolean; order: string[]; from: HTMLElement } | null>(null);
	const rowId = (id: string) => `${instance}-row-${encodeURIComponent(id)}`;
	const buttonId = (id: string) => `${instance}-add-${encodeURIComponent(id)}`;
	useLayoutEffect(() => {
		const target = pendingFocus.current;
		if (!target || busy) return;
		if (target.order.length !== order.length || !target.order.every((id, index) => id === order[index])) return;
		pendingFocus.current = null;
		if (document.activeElement !== target.from && document.activeElement !== document.body) return;
		const row = document.getElementById(target.catalog ? buttonId(target.id) : rowId(target.id));
		(row?.querySelector<HTMLElement>("[data-model-grip]") ?? row)?.focus();
	});

	function save(next: string[], from: HTMLElement | null, id: string, inCatalog = false) {
		if (busy || saving.current) return;
		saving.current = true;
		const target = from && { id, catalog: inCatalog, order: next, from };
		pendingFocus.current = target;
		void onChange(next).then(
			() => {
				saving.current = false;
			},
			() => {
				saving.current = false;
				if (pendingFocus.current === target) pendingFocus.current = null;
			},
		);
	}

	function move(index: number, to: number, from: HTMLElement | null) {
		const id = order[index];
		if (!id || index === to || to < 0 || to >= order.length) return;
		const next = order.filter((choice) => choice !== id);
		next.splice(to, 0, id);
		save(next, from, id);
	}

	function clearDrag() {
		drag.current = null;
		setPreview(null);
	}

	function beginDrag(event: PointerEvent<HTMLButtonElement>, index: number) {
		if (busy || saving.current || !event.isPrimary || event.button !== 0) return;
		const list = event.currentTarget.closest("ul");
		if (!list) return;
		// WebKit leaves mouse-pressed buttons unfocused. Keep Escape on the grip without focusing touch drags.
		if (event.pointerType === "mouse") {
			event.preventDefault();
			event.currentTarget.focus({ preventScroll: true, focusVisible: false });
		}
		event.currentTarget.setPointerCapture(event.pointerId);
		const centers = Array.from(list.children, (row) => {
			const rect = row.getBoundingClientRect();
			return rect.top + rect.height / 2;
		});
		drag.current = { pointer: event.pointerId, index, startY: event.clientY, centers, over: index };
	}

	function dragPosition(event: PointerEvent<HTMLButtonElement>) {
		const current = drag.current;
		if (!current || current.pointer !== event.pointerId) return null;
		const offset = event.clientY - current.startY;
		const y = (current.centers[current.index] ?? current.startY) + offset;
		const crossed =
			offset < 0
				? current.centers.findIndex((center) => center >= y)
				: current.centers.findLastIndex((center) => center <= y);
		return { index: current.index, over: crossed < 0 ? current.index : crossed, offset };
	}

	function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
		if (busy || event.nativeEvent.isComposing) return;
		if (event.key === "Escape" && drag.current) {
			event.preventDefault();
			event.stopPropagation();
			event.currentTarget.releasePointerCapture(drag.current.pointer);
			clearDrag();
			return;
		}
		const moves: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: order.length - 1 };
		const to = moves[event.key];
		if (typeof to !== "number") return;
		event.preventDefault();
		move(index, to, event.currentTarget);
	}

	return (
		<div>
			<ListGroup
				title={t("models.order.selected")}
				footer={
					hint || (resetLabel && first) ? (
						<span className="flex flex-wrap items-center gap-x-[var(--spacing-2)]">
							{hint && <span>{hint}</span>}
							{footer}
							{resetLabel && first ? (
								<Button
									variant="link"
									size="sm"
									className="ms-auto"
									disabled={busy}
									onClick={(event) => save([], event.currentTarget, first, true)}
								>
									{resetLabel}
								</Button>
							) : null}
						</span>
					) : (
						footer
					)
				}
			>
				{order.length === 0 && inherited ? <ListValue title={inherited.title} value={inherited.name ?? ""} /> : null}
				{order.map((id, index) => {
					const choice = catalog.get(id);
					const display = choice ? modelChoicePresentation(choice, { allowDevice }, t) : undefined;
					const label = choice?.name ?? t("models.order.unavailable");
					const subtitle = [index === 0 ? t("models.order.primary") : undefined, display?.subtitle]
						.filter(Boolean)
						.join(" · ");
					const moving = preview?.index === index;
					const insert = preview?.over === index && !moving ? (preview.index > index ? "before" : "after") : null;
					return (
						<li
							key={id}
							id={rowId(id)}
							tabIndex={-1}
							className={cn(
								"relative flex min-h-[var(--row-height)] items-center gap-[var(--spacing-2)] px-[var(--spacing-4)] py-[var(--spacing-3)]",
								moving &&
									"z-10 rounded-[var(--radius-control-sm)] bg-[var(--color-bg-raised)] shadow-[var(--shadow-lg)]",
							)}
							style={moving ? { transform: `translateY(${preview.offset}px)` } : undefined}
						>
							{insert && (
								<span
									aria-hidden="true"
									data-insert={insert}
									className="pointer-events-none absolute inset-x-[var(--spacing-4)] z-20 rounded-full border-t-2 border-[var(--focus-color)] data-[insert=before]:top-0 data-[insert=after]:bottom-0"
								/>
							)}
							{order.length > 1 ? (
								<IconButton
									size="sm"
									data-model-grip=""
									style={{ touchAction: "none", cursor: busy ? "not-allowed" : moving ? "grabbing" : "grab" }}
									aria-label={t("models.order.move", { name: label })}
									aria-keyshortcuts="ArrowUp ArrowDown Home End"
									aria-disabled={busy}
									onPointerDown={(event) => beginDrag(event, index)}
									onPointerMove={(event) => {
										const position = dragPosition(event);
										if (!position || !drag.current) return;
										if (position.over !== drag.current.over) {
											drag.current.over = position.over;
											if (event.pointerType === "touch") onDragStep?.();
										}
										setPreview(position);
									}}
									onPointerUp={(event) => {
										const position = dragPosition(event);
										if (!position) return;
										clearDrag();
										move(position.index, position.over, null);
									}}
									onPointerCancel={clearDrag}
									onLostPointerCapture={clearDrag}
									onKeyDown={(event) => handleKey(event, index)}
								>
									<GripVertical size={16} aria-hidden="true" />
								</IconButton>
							) : null}
							<div className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]">
								<span className="truncate text-body font-medium text-[var(--color-text-primary)]">{label}</span>
								{subtitle ? (
									<span className="truncate text-caption text-[var(--color-text-tertiary)]">
										<DeviceText embedded name={choice?.deviceName} text={subtitle} status={choice?.deviceStatus} />
									</span>
								) : null}
							</div>
							{display?.badges}
							{id !== fallbackId && (!keepOne || order.length > 1) ? (
								<IconButton
									size="sm"
									className="shrink-0"
									aria-label={t("models.order.remove", { name: label })}
									aria-disabled={busy}
									onClick={(event) => {
										const next = order.filter((choice) => choice !== id);
										const adjacent = next[index] ?? next.at(-1);
										save(next, event.currentTarget, adjacent ?? id, !adjacent);
									}}
								>
									<X size={16} aria-hidden="true" />
								</IconButton>
							) : null}
						</li>
					);
				})}
			</ListGroup>
			{remaining.length ? (
				<ListGroup title={t("models.catalog")}>
					{remaining.map((choice) => {
						const display = modelChoicePresentation(choice, { allowDevice, allowLocal: !!onAddLocal }, t);
						return (
							<ListRow
								key={choice.id}
								id={buttonId(choice.id)}
								title={choice.name}
								subtitle={
									display.subtitle ? (
										<DeviceText
											embedded
											name={choice.deviceName}
											text={display.subtitle}
											status={choice.deviceStatus}
										/>
									) : undefined
								}
								trailing={
									<span className="flex items-center gap-[var(--spacing-2)]">
										{display.badges}
										<Plus size={16} aria-hidden="true" />
									</span>
								}
								disabled={display.scopeBlocked || !choice.usable}
								aria-disabled={busy || display.scopeBlocked || !choice.usable}
								aria-label={t("models.order.add", { name: choice.name })}
								aria-description={display.subtitle}
								onClick={(event) => {
									if (busy) return;
									if (choice.source === "local") {
										onAddLocal?.(choice.id);
										return;
									}
									save(add(choice.id), event.currentTarget, choice.id);
								}}
							/>
						);
					})}
				</ListGroup>
			) : null}
		</div>
	);
}
