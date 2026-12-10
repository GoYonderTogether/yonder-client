import { cn, UnreadBadge } from "@yonder/ui-components";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, useVelocity } from "motion/react";
import type { PointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { shellHaptic } from "../navigation/feedback.ts";
import type { TabId } from "../navigation/routes.ts";
import { MOBILE_TABS } from "../navigation/routes.ts";
import { LiquidGlassSvgDefs } from "./liquid-glass-filter.tsx";
import { TAB_ICONS } from "./tab-icons.tsx";
import type { TabUnreadMap } from "./tab-unread.ts";
import { useChromeSize } from "./use-chrome-size.ts";

export interface MobileDockProps {
	/** Root tabs share the frame's dock. A pushed chat keeps its composer on its own page. */
	root?: boolean;
	inert?: boolean;
	/** The composer, or nothing (「我」 and its settings have none). */
	composer: ReactNode | null;
	/** The tab bar is hidden while a detail is pushed; the composer stays. */
	showTabs: boolean;
	current: TabId;
	onSelect: (tab: TabId) => void;
	labels: Record<TabId, string>;
	ariaLabel: string;
	botTab?: { label: string; active: boolean; icon: ReactNode; onSelect(): void } | undefined;
	unread?: TabUnreadMap | undefined;
	onHeightChange?: (height: number) => void;
}

const LENS_SPRING = { stiffness: 460, damping: 34, mass: 0.78 };
const DRAG_THRESHOLD = 6;
/** How far the pressed lens lifts and magnifies, and how much of the bar it hides while it does. */
const LENS_LIFT = 1.22;
const LENS_MASK = 0.68;
/** The frosted pill is cut out a little inside the lens so its feathered edge hides under the glass. */
const LENS_CUT = 0.5;

/**
 * The phone's floating bottom dock: one consistent Liquid Glass composer pill above an iOS 26-style
 * floating Liquid Glass tab pill with spring-sliding lens and continuous finger-scrubbing.
 */
export function MobileDock({
	root = false,
	inert,
	composer,
	showTabs,
	current,
	onSelect,
	labels,
	ariaLabel,
	botTab,
	unread: unreadByTab,
	onHeightChange,
}: MobileDockProps) {
	const ref = useChromeSize(root ? "--native-root-dock-height" : "--native-dock-height", true, onHeightChange);
	const badgeBase = useId();
	const nativeGlassMode =
		typeof window !== "undefined"
			? (window as unknown as { __YONDER_NATIVE_GLASS_MODE__?: string }).__YONDER_NATIVE_GLASS_MODE__
			: undefined;
	const syncNativeTabBar =
		typeof window !== "undefined"
			? (window as unknown as { __YONDER_SYNC_NATIVE_TAB_BAR__?: (payload: unknown) => void })
					.__YONDER_SYNC_NATIVE_TAB_BAR__
			: undefined;
	const usesNativeTabs = Boolean(root && nativeGlassMode && syncNativeTabBar);

	const itemsRef = useRef<readonly TabPillItem[]>([]);
	const items: TabPillItem[] = MOBILE_TABS.map((tab) => {
		const Icon = TAB_ICONS[tab];
		if (tab === "ai" && botTab)
			return {
				id: tab,
				bot: true,
				...botTab,
				displayLabel: shortTabLabel(botTab.label),
			};
		return {
			id: tab,
			bot: false,
			label: labels[tab],
			displayLabel: labels[tab],
			active: tab === current,
			icon: <Icon className="icon-scaled" size={24} selected={tab === current} />,
			onSelect: () => onSelect(tab),
		};
	});
	itemsRef.current = items;

	// Keep the iOS 26 native UIGlassEffect / UITabBar overlay synchronized with shell state and theme.
	const nativeItemsJson = JSON.stringify(
		items.map((item) => {
			const u = unreadByTab?.[item.id];
			const badge = u?.count ? (u.count > 99 ? "99+" : String(u.count)) : u?.dot ? "•" : undefined;
			return { id: item.id, label: item.displayLabel, active: item.active, badge };
		}),
	);

	useEffect(() => {
		if (!usesNativeTabs || !syncNativeTabBar || !nativeGlassMode) return;
		const nativeItems = JSON.parse(nativeItemsJson) as Array<{
			id: string;
			label: string;
			active: boolean;
			badge?: string;
		}>;
		const publish = () => {
			const theme = document.documentElement.dataset.theme ?? "light";
			syncNativeTabBar({
				mode: nativeGlassMode,
				visible: showTabs && !inert,
				theme,
				items: nativeItems,
			});
		};
		publish();
		const observer = new MutationObserver(publish);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
		return () => {
			observer.disconnect();
		};
	}, [inert, nativeGlassMode, nativeItemsJson, showTabs, syncNativeTabBar, usesNativeTabs]);

	useEffect(() => {
		if (!usesNativeTabs || !syncNativeTabBar || !nativeGlassMode) return;
		const onNativeSelect = (event: Event) => {
			const id = (event as CustomEvent<{ id?: string }>).detail?.id;
			const match = itemsRef.current.find((item) => item.id === id);
			if (match && !match.active) match.onSelect();
		};
		window.addEventListener("yonder-native-tab", onNativeSelect);
		return () => {
			window.removeEventListener("yonder-native-tab", onNativeSelect);
			syncNativeTabBar({ mode: nativeGlassMode, visible: false, items: [] });
		};
	}, [nativeGlassMode, syncNativeTabBar, usesNativeTabs]);

	if (!composer && !showTabs)
		return (
			<div
				data-mobile-dock
				data-mobile-dock-root={root || undefined}
				ref={ref}
				className="shrink-0"
				style={{ height: "var(--dock-bottom-inset, var(--safe-area-bottom, env(safe-area-inset-bottom)))" }}
			/>
		);

	return (
		<div
			data-mobile-dock
			data-mobile-dock-root={root || undefined}
			data-mobile-dock-floating="true"
			inert={inert}
			aria-hidden={inert || undefined}
			ref={ref}
			className="pointer-events-none relative z-20 flex shrink-0 flex-col gap-[var(--spacing-2)] px-[var(--spacing-3)] pt-[var(--spacing-2)]"
			style={{ paddingBottom: "var(--dock-bottom-inset, var(--safe-area-bottom, env(safe-area-inset-bottom)))" }}
		>
			{!usesNativeTabs && showTabs ? <LiquidGlassSvgDefs /> : null}
			{composer ? (
				<div data-mobile-composer-slot className={cn("pointer-events-auto", !showTabs && "pb-[var(--spacing-2)]")}>
					{composer}
				</div>
			) : null}
			{showTabs ? (
				usesNativeTabs ? (
					<div
						aria-hidden="true"
						data-native-tab-spacer
						className="mb-[var(--spacing-2)] h-[calc(var(--tabbar-height)+var(--spacing-2))] shrink-0"
					/>
				) : (
					<LiquidTabPill items={items} ariaLabel={ariaLabel} unreadByTab={unreadByTab} badgeBase={badgeBase} />
				)
			) : null}
		</div>
	);
}

interface TabPillItem {
	id: TabId;
	bot: boolean;
	label: string;
	displayLabel: string;
	active: boolean;
	icon: ReactNode;
	onSelect(): void;
}

/**
 * Floating Liquid Glass tab pill with continuous finger-scrubbing and spring-gliding lens.
 * Dragging across the bar lifts and magnifies the glass lens, firing selection haptics across
 * each tab boundary and committing the target tab on release.
 */
function LiquidTabPill({
	items,
	ariaLabel,
	unreadByTab,
	badgeBase,
}: {
	items: readonly TabPillItem[];
	ariaLabel: string;
	unreadByTab?: TabUnreadMap | undefined;
	badgeBase: string;
}) {
	const reduced = useReducedMotion();
	const listRef = useRef<HTMLUListElement>(null);
	const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
	const activeIndex = Math.max(
		0,
		items.findIndex((item) => item.active),
	);
	const [dragging, setDragging] = useState(false);
	const [pressed, setPressed] = useState(false);
	const [hoverIndex, setHoverIndex] = useState<number | null>(null);
	const [ready, setReady] = useState(false);
	const [listWidth, setListWidth] = useState(0);
	const lifted = dragging || pressed;

	const rawX = useMotionValue(0);
	const rawWidth = useMotionValue(0);
	const springX = useSpring(rawX, reduced ? { stiffness: 1000, damping: 100 } : LENS_SPRING);
	const springWidth = useSpring(rawWidth, reduced ? { stiffness: 1000, damping: 100 } : LENS_SPRING);
	// The lens stretches along its travel and squashes across it, like a drop of glass being pushed.
	const velocity = useVelocity(springX);
	const stretchX = useTransform(velocity, [-2400, 0, 2400], reduced ? [1, 1, 1] : [1.16, 1, 1.16]);
	const squashY = useTransform(velocity, [-2400, 0, 2400], reduced ? [1, 1, 1] : [0.9, 1, 0.9]);
	const contentX = useTransform(springX, (value) => -value);

	const drag = useRef<{
		pointerId: number;
		startX: number;
		moved: boolean;
		lastIndex: number;
		suppressClick: boolean;
	} | null>(null);

	const measureIndex = useCallback((index: number) => {
		const list = listRef.current;
		const cell = itemRefs.current[index];
		if (!list || !cell) return null;
		const listRect = list.getBoundingClientRect();
		const cellRect = cell.getBoundingClientRect();
		if (!Number.isFinite(cellRect.width) || cellRect.width <= 0) return null;
		const left = Number.isFinite(cellRect.left) && Number.isFinite(listRect.left) ? cellRect.left - listRect.left : 0;
		if (Number.isFinite(listRect.width) && listRect.width > 0) setListWidth(listRect.width);
		return { left, width: cellRect.width };
	}, []);

	useLayoutEffect(() => {
		if (dragging) return;
		const box = measureIndex(activeIndex);
		if (!box) return;
		if (!ready) {
			rawX.jump(box.left);
			rawWidth.jump(box.width);
			springX.jump(box.left);
			springWidth.jump(box.width);
			setReady(true);
		} else {
			rawX.set(box.left);
			rawWidth.set(box.width);
		}
	}, [activeIndex, dragging, measureIndex, ready, rawX, rawWidth, springX, springWidth]);

	useEffect(() => {
		const list = listRef.current;
		if (!list || typeof ResizeObserver !== "function") return;
		const observer = new ResizeObserver(() => {
			const box = measureIndex(activeIndex);
			if (!box) return;
			rawX.jump(box.left);
			rawWidth.jump(box.width);
			springX.jump(box.left);
			springWidth.jump(box.width);
			setReady(true);
		});
		observer.observe(list);
		return () => observer.disconnect();
	}, [activeIndex, measureIndex, rawX, rawWidth, springX, springWidth]);

	const indexAtClientX = (clientX: number) => {
		const list = listRef.current;
		if (!list) return activeIndex;
		const rect = list.getBoundingClientRect();
		if (rect.width <= 0) return activeIndex;
		const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
		return Math.min(items.length - 1, Math.floor(ratio * items.length));
	};

	const onPointerDown = (event: PointerEvent<HTMLUListElement>) => {
		if (event.button !== 0) return;
		const idx = indexAtClientX(event.clientX);
		if (idx === activeIndex) setPressed(true);
		drag.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			moved: false,
			lastIndex: idx,
			suppressClick: false,
		};
	};

	const onPointerMove = (event: PointerEvent<HTMLUListElement>) => {
		const state = drag.current;
		if (!state || state.pointerId !== event.pointerId) return;
		const delta = Math.abs(event.clientX - state.startX);
		if (!state.moved && delta < DRAG_THRESHOLD) return;
		if (!state.moved) {
			state.moved = true;
			setDragging(true);
			event.currentTarget.setPointerCapture?.(event.pointerId);
		}
		const list = listRef.current;
		if (!list) return;
		const listRect = list.getBoundingClientRect();
		const targetIndex = indexAtClientX(event.clientX);
		const targetBox = measureIndex(targetIndex);
		if (targetBox) {
			// Continuous finger-tracking centered under the pointer, with soft edge damping.
			const idealLeft = event.clientX - listRect.left - targetBox.width / 2;
			const maxLeft = Math.max(0, listRect.width - targetBox.width);
			const clamped =
				idealLeft < 0 ? idealLeft * 0.18 : idealLeft > maxLeft ? maxLeft + (idealLeft - maxLeft) * 0.18 : idealLeft;
			rawX.set(clamped);
			rawWidth.set(targetBox.width);
		}
		if (targetIndex !== state.lastIndex) {
			state.lastIndex = targetIndex;
			setHoverIndex(targetIndex);
			shellHaptic("selection");
		}
	};

	const finishDrag = (event: PointerEvent<HTMLUListElement>, commit: boolean) => {
		const state = drag.current;
		if (!state || state.pointerId !== event.pointerId) return;
		const wasMoved = state.moved;
		const targetIndex = state.lastIndex;
		setPressed(false);
		drag.current = wasMoved
			? { pointerId: -1, startX: 0, moved: false, lastIndex: targetIndex, suppressClick: true }
			: null;
		setDragging(false);
		setHoverIndex(null);
		if (wasMoved && commit) {
			const target = items[targetIndex];
			if (target && !target.active) target.onSelect();
			else {
				const box = measureIndex(activeIndex);
				if (box) {
					rawX.set(box.left);
					rawWidth.set(box.width);
				}
			}
		} else if (wasMoved) {
			const box = measureIndex(activeIndex);
			if (box) {
				rawX.set(box.left);
				rawWidth.set(box.width);
			}
		}
	};

	const visualActive = hoverIndex ?? activeIndex;

	const maskLeft = useTransform(
		[springX, springWidth],
		([x, w]: number[]) => `${(x ?? 0) + (w ?? 0) / 2 - (w ?? 0) * LENS_MASK}px`,
	);
	const cutLeft = useTransform(
		[springX, springWidth],
		([x, w]: number[]) => `${(x ?? 0) + (w ?? 0) / 2 - (w ?? 0) * LENS_CUT}px`,
	);
	const cutRight = useTransform(
		[springX, springWidth],
		([x, w]: number[]) => `${(x ?? 0) + (w ?? 0) / 2 + (w ?? 0) * LENS_CUT}px`,
	);
	const maskRight = useTransform(
		[springX, springWidth],
		([x, w]: number[]) => `${(x ?? 0) + (w ?? 0) / 2 + (w ?? 0) * LENS_MASK}px`,
	);

	const lens = ready ? (
		<motion.span
			aria-hidden="true"
			data-liquid-lens
			style={{ x: springX, width: springWidth, scaleX: stretchX, scaleY: squashY }}
			animate={{ scale: lifted ? LENS_LIFT : 1 }}
			transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 20, mass: 0.7 }}
			className="pointer-events-none absolute inset-y-0 start-0 rounded-[var(--radius-full)] glass-lens"
		>
			{/* A copy of the whole bar, clipped by the lens and slid so it sits exactly over the real one;
			    the lens' own scale is what magnifies it. */}
			<motion.span
				data-liquid-lens-content
				style={{ x: contentX, width: listWidth }}
				className="absolute inset-y-0 start-0 flex items-stretch gap-[var(--spacing-1)]"
			>
				{items.map(({ id, bot, displayLabel, icon }, index) => (
					<span key={id} className={cn("min-w-0 flex-1", bot && "min-w-[calc(var(--spacing-10)+var(--spacing-3))]")}>
						<span
							className={cn(
								"flex size-full flex-col items-center justify-center gap-[var(--spacing-hair)]",
								"text-[length:var(--text-tab)] font-medium leading-[var(--text-tab--line-height)]",
								index === visualActive ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-tertiary)]",
							)}
						>
							<span data-lens-icon className="relative inline-flex items-center justify-center">
								{icon}
							</span>
							<span className="max-w-full truncate px-[var(--spacing-1)]">{displayLabel}</span>
						</span>
					</span>
				))}
			</motion.span>
		</motion.span>
	) : null;

	return (
		<motion.nav
			aria-label={ariaLabel}
			style={
				{ "--lens-l": maskLeft, "--lens-r": maskRight, "--cut-l": cutLeft, "--cut-r": cutRight } as Record<
					string,
					unknown
				>
			}
			data-mobile-tab-pill
			data-dragging={lifted || undefined}
			className="pointer-events-auto relative mx-auto mb-[var(--spacing-2)] w-full max-w-[var(--width-form)] rounded-[var(--radius-full)] p-[var(--spacing-1)]"
		>
			{/* The glass is a sibling, not an ancestor, of the lens: a nested backdrop-filter would only see
			    the pill's own pixels instead of the page behind it. */}
			<span
				aria-hidden="true"
				className="glass-pill pointer-events-none absolute inset-0 rounded-[var(--radius-full)]"
			/>
			<div className="relative">
				<ul
					ref={listRef}
					data-tab-list
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onPointerUp={(event) => finishDrag(event, true)}
					onPointerCancel={(event) => finishDrag(event, false)}
					className="relative z-10 flex h-[var(--tabbar-height)] touch-pan-y items-stretch gap-[var(--spacing-1)] select-none"
				>
					{items.map(({ id, bot, label, displayLabel, active, icon, onSelect: selectTab }, index) => {
						const tabUnread = unreadByTab?.[id];
						const unread = tabUnread?.count || tabUnread?.dot ? tabUnread : undefined;
						const highlighted = index === visualActive;
						return (
							<li
								key={id}
								ref={(node) => {
									itemRefs.current[index] = node;
								}}
								className={cn(
									"relative z-10 min-w-0 flex-1",
									bot && "min-w-[calc(var(--spacing-10)+var(--spacing-3))]",
								)}
							>
								<button
									type="button"
									data-pressable
									onClick={() => {
										if (drag.current?.suppressClick) {
											drag.current = null;
											return;
										}
										if (!active) shellHaptic("selection");
										selectTab();
									}}
									aria-label={label}
									data-bot-tab={bot || undefined}
									aria-describedby={unread ? `${badgeBase}-${id}` : undefined}
									aria-current={active ? "page" : undefined}
									className={cn(
										"flex size-full touch-manipulation select-none flex-col items-center justify-center gap-[var(--spacing-hair)] rounded-[var(--radius-full)]",
										"text-[length:var(--text-tab)] font-medium leading-[var(--text-tab--line-height)] transition-colors duration-[var(--duration-fast)]",
										"focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]",
										highlighted ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-tertiary)]",
									)}
								>
									{/* A tab glyph turns from grey to its own colour; the Bot's avatar keeps its own colours,
								    so it greys out when away and gains a ring when current (shell-chrome.css). */}
									<span data-press-target className="relative inline-flex items-center justify-center">
										{icon}
										{unread ? (
											<>
												<span id={`${badgeBase}-${id}`} className="sr-only">
													{unread.label}
												</span>
												<UnreadBadge
													count={unread.count || 1}
													label={unread.label}
													dot={!unread.count}
													className="absolute -end-[var(--spacing-2)] -top-[var(--spacing-1)]"
												/>
											</>
										) : null}
									</span>
									<span className="max-w-full truncate px-[var(--spacing-1)]">{displayLabel}</span>
								</button>
							</li>
						);
					})}
				</ul>
				{lens}
			</div>
		</motion.nav>
	);
}

function shortTabLabel(label: string) {
	const chars =
		typeof Intl.Segmenter === "function"
			? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(label), ({ segment }) => segment)
			: Array.from(label);
	return chars.length > 6 ? `${chars.slice(0, 6).join("")}…` : label;
}
