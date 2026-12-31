import { cn, UnreadBadge } from "@yonder/ui-components";
import { AnimatePresence } from "motion/react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { TabId, TabLabels } from "../navigation/routes.ts";
import { MOBILE_TABS } from "../navigation/routes.ts";
import { LiquidLensBar, type LiquidLensItem } from "./liquid-lens-bar.tsx";
import { TabIcon } from "./tab-icons.tsx";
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
	labels: TabLabels;
	ariaLabel: string;
	botTab?:
		| {
				label: string;
				active: boolean;
				icon: ReactNode;
				onSelect(): void;
				picker?: ((close: () => void) => ReactNode) | undefined;
		  }
		| undefined;
	unread?: TabUnreadMap | undefined;
	onHeightChange?: (height: number) => void;
}

/** The composer floats above the tabs. Only the moving selection has a background. */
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
	// A pushed detail removes the root dock but leaves the list mounted underneath.
	// Keep its last measured inset so the browser cannot clamp a near-bottom scroll position.
	const ref = useChromeSize(
		root ? "--native-root-dock-height" : "--native-dock-height",
		true,
		onHeightChange,
		true,
		root ? "retain" : "release",
	);
	const badgeBase = useId();
	const [expanded, setExpanded] = useState(false);
	const picker = root && showTabs && botTab?.active ? botTab.picker : undefined;
	if (!picker && expanded) setExpanded(false);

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

	const itemsRef = useRef<readonly LiquidLensItem[]>([]);
	const items: LiquidLensItem[] = MOBILE_TABS.filter((tab) => labels[tab] !== undefined).map((tab) => {
		const tabUnread = unreadByTab?.[tab];
		const unread = tabUnread?.count || tabUnread?.dot ? tabUnread : undefined;
		const badge = (key: string) =>
			unread ? (
				<UnreadBadge
					key={key}
					count={unread.count || 1}
					label={unread.label}
					dot={!unread.count}
					className="absolute -end-[var(--spacing-2)] -top-[var(--spacing-1)]"
				/>
			) : null;
		/** The same cell in both layers: the bar's muted outline, and the lens' coloured form. */
		const cell = (icon: ReactNode, label: string, selected: boolean, layer: "base" | "lens") => (
			<span
				data-liquid-layer={layer}
				className={cn(
					"flex flex-col items-center justify-center gap-[var(--spacing-hair)]",
					"text-tab font-medium",
					selected ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-tertiary)]",
				)}
			>
				<span className="relative inline-flex items-center justify-center">
					{icon}
					{badge("badge")}
				</span>
				<span className="max-w-full truncate px-[var(--spacing-1)]">{label}</span>
			</span>
		);
		const describedBy = unread ? `${badgeBase}-${tab}` : undefined;
		if (tab === "ai" && botTab) {
			const displayLabel = shortTabLabel(botTab.label);
			return {
				id: tab,
				label: botTab.label,
				selected: botTab.active,
				onSelect: botTab.onSelect,
				...(picker && { expanded, onReselect: () => setExpanded((value) => !value) }),
				className: "min-w-[calc(var(--spacing-10)+var(--spacing-3))]",
				render: (layer) => cell(botTab.icon, displayLabel, layer === "lens", layer),
			};
		}
		return {
			id: tab,
			label: labels[tab] ?? "",
			selected: tab === current,
			onSelect: () => onSelect(tab),
			render: (layer) => (
				<>
					{layer === "base" && describedBy ? (
						<span id={describedBy} className="sr-only">
							{unread?.label}
						</span>
					) : null}
					{cell(<TabIcon tab={tab} selected={layer === "lens"} />, labels[tab] ?? "", layer === "lens", layer)}
				</>
			),
		};
	});
	itemsRef.current = items;

	// Keep the iOS 26 native UIGlassEffect / UITabBar overlay synchronized with shell state and theme.
	const nativeItemsJson = JSON.stringify(
		items.map((item) => {
			const u = unreadByTab?.[item.id as TabId];
			const badge = u?.count ? (u.count > 99 ? "99+" : String(u.count)) : u?.dot ? "•" : undefined;
			return { id: item.id, label: item.label, active: item.selected, badge };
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
			if (match?.selected) match.onReselect?.();
			else match?.onSelect();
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
			{composer ? (
				<div data-mobile-composer-slot className={cn("pointer-events-auto", !showTabs && "pb-[var(--spacing-2)]")}>
					{composer}
				</div>
			) : null}
			<AnimatePresence>{expanded && picker?.(() => setExpanded(false))}</AnimatePresence>
			{showTabs ? (
				usesNativeTabs ? (
					<div
						aria-hidden="true"
						data-native-tab-spacer
						className="mb-[var(--spacing-2)] h-[calc(var(--tabbar-height)+var(--spacing-2))] shrink-0"
					/>
				) : (
					<LiquidLensBar items={items} ariaLabel={ariaLabel} />
				)
			) : null}
		</div>
	);
}

function shortTabLabel(label: string) {
	const chars =
		typeof Intl.Segmenter === "function"
			? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(label), ({ segment }) => segment)
			: Array.from(label);
	return chars.length > 6 ? `${chars.slice(0, 6).join("")}…` : label;
}
