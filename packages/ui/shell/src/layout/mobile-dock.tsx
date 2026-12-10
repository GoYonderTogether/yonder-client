import { cn, UnreadBadge } from "@yonder/ui-components";
import type { ReactNode } from "react";
import { useEffect, useId, useRef } from "react";
import type { TabId } from "../navigation/routes.ts";
import { MOBILE_TABS } from "../navigation/routes.ts";
import { LiquidLensBar, type LiquidLensItem } from "./liquid-lens-bar.tsx";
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

/**
 * The phone's floating bottom dock: one consistent Liquid Glass composer pill above a short
 * Liquid Glass tab bar whose lens follows the finger (see `LiquidLensBar`).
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

	const itemsRef = useRef<readonly LiquidLensItem[]>([]);
	const items: LiquidLensItem[] = MOBILE_TABS.map((tab) => {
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
					"text-[length:var(--text-tab)] font-medium leading-[var(--text-tab--line-height)]",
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
				className: "min-w-[calc(var(--spacing-10)+var(--spacing-3))]",
				render: (layer) => cell(botTab.icon, displayLabel, layer === "lens", layer),
			};
		}
		const Icon = TAB_ICONS[tab];
		return {
			id: tab,
			label: labels[tab],
			selected: tab === current,
			onSelect: () => onSelect(tab),
			render: (layer) => (
				<>
					{layer === "base" && describedBy ? (
						<span id={describedBy} className="sr-only">
							{unread?.label}
						</span>
					) : null}
					{cell(
						<Icon className="icon-scaled" size={22} selected={layer === "lens"} />,
						labels[tab],
						layer === "lens",
						layer,
					)}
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
			if (match && !match.selected) match.onSelect();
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
