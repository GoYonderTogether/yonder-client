import { cn, IconButton, SearchInput } from "@yonder/ui-components";
import { LiquidLensBar, useDismiss, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Search, X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type WebChatAnchor, WebChatPopover } from "../app/web-chat-popover.tsx";
import { usePreviewHistory } from "../preview/use-preview-history.ts";
import "./conversation-search.css";

type Controls = { compact: boolean; close: () => void; choose: (after: () => void) => void };
type SearchProps = {
	label: string;
	initialOpen?: boolean;
	onCancel?: () => void;
	children: (controls: Controls) => ReactNode;
};

/** Chat and records share the native dialog, Back handling and anchored desktop popover. */
export function SearchLauncher({ label, initialOpen = false, onCancel, children }: SearchProps) {
	const { desktop } = useShellChrome();
	const [open, setOpen] = useState(initialOpen);
	const trigger = (anchor?: WebChatAnchor) => (
		<IconButton
			size="sm"
			aria-label={label}
			aria-haspopup="dialog"
			aria-expanded={open}
			title={label}
			onClick={() => setOpen(true)}
			{...anchor}
		>
			<Search size={ICON_SIZE.md} aria-hidden="true" />
		</IconButton>
	);
	if (desktop)
		return (
			<WebChatPopover label={label} trailing initialOpen={initialOpen} trigger={trigger}>
				{(close) =>
					children({
						compact: true,
						close,
						choose: (after) => {
							close();
							after();
						},
					})
				}
			</WebChatPopover>
		);
	return (
		<>
			{trigger()}
			{open && (
				<SearchDialog
					label={label}
					onDismiss={(after) => {
						if (!after) onCancel?.();
						setOpen(false);
						after?.();
					}}
				>
					{children}
				</SearchDialog>
			)}
		</>
	);
}

export function SearchDialog({
	label,
	onDismiss,
	children,
}: Pick<SearchProps, "label" | "children"> & { onDismiss: (after?: () => void) => void }) {
	const ref = useRef<HTMLDialogElement>(null);
	const dismiss = (after?: () => void) => {
		const dialog = ref.current;
		if (!dialog || dialog.hasAttribute("data-exiting")) return;
		dialog.setAttribute("data-exiting", "");
		const fade = dialog.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === "opacity");
		const finish = () => {
			if (dialog.open) onDismiss(after);
		};
		if (fade) void fade.finished.then(finish, finish);
		else finish();
	};
	const cancel = () => dismiss();
	useDismiss(true, cancel, 19);
	usePreviewHistory(cancel, true);
	useLayoutEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		dialog.showModal();
		dialog.querySelector("input")?.focus({ preventScroll: true });
		return () => dialog.close();
	}, []);
	return (
		<dialog
			ref={ref}
			aria-label={label}
			closedby="any"
			data-conversation-search
			onCancel={(event) => {
				event.preventDefault();
				cancel();
			}}
			className="fixed m-0 top-[var(--app-offset-top,0px)] h-[var(--app-height,100dvh)] w-full max-h-none max-w-none overflow-hidden bg-transparent p-0 text-[var(--color-text-primary)] backdrop:bg-[color-mix(in_srgb,var(--color-bg-page)_55%,transparent)] backdrop:backdrop-blur-2xl"
		>
			{children({ compact: false, close: cancel, choose: dismiss })}
		</dialog>
	);
}

export function SearchPanel<K extends string>({
	searchFirst = false,
	label,
	compact = false,
	close,
	query,
	onQuery,
	placeholder,
	options,
	selected,
	onSelect,
	extra,
	beforeList,
	list,
	listKey,
	show,
	previousTop,
	children,
}: {
	label: string;
	searchFirst?: boolean;
	compact?: boolean;
	close?: (() => void) | undefined;
	query: string;
	onQuery: (value: string) => void;
	placeholder: string;
	options: readonly { id: K; label: string }[];
	selected: K;
	onSelect: (id: K) => void;
	extra?: ReactNode;
	beforeList?: ReactNode;
	list: RefObject<HTMLDivElement | null>;
	listKey: string;
	show: boolean;
	previousTop?: number | undefined;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const input = useRef<HTMLDivElement>(null);
	const focusSearch = () => input.current?.querySelector("input")?.focus({ preventScroll: true });
	useEffect(() => {
		if (compact) input.current?.querySelector("input")?.focus({ preventScroll: true });
	}, [compact]);
	// The dialog is shown after layout, and the keyboard can change usable height later.
	useEffect(() => {
		const element = list.current;
		if (!element || !previousTop) return;
		element.scrollTop = previousTop;
		let applied = element.scrollTop;
		if (applied >= previousTop) return;
		const observer = new ResizeObserver(() => {
			if (element.scrollTop !== applied || list.current !== element) return observer.disconnect();
			element.scrollTop = previousTop;
			applied = element.scrollTop;
			if (applied >= previousTop) observer.disconnect();
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [previousTop, list]);
	const categories = close && (
		<LiquidLensBar
			ariaLabel={label}
			className={cn(
				"mb-0 max-w-none",
				searchFirst ? "search-categories" : "glass-control [--tabbar-height:var(--control-md)]",
			)}
			cellClassName={cn("text-body", !searchFirst && "font-medium")}
			items={options.map(({ id, label }) => ({
				id,
				label,
				selected: selected === id,
				render: (layer) => (
					<span className={cn("truncate", layer === "lens" && "text-[var(--color-accent-text)]")}>{label}</span>
				),
				onSelect: () => {
					onSelect(id);
					focusSearch();
				},
			}))}
		/>
	);
	return (
		<div
			className={cn(
				"flex flex-col",
				!searchFirst && "gap-[var(--spacing-2)]",
				close &&
					!compact &&
					"h-full px-[var(--spacing-5)] pt-[max(var(--spacing-4),var(--safe-area-top,env(safe-area-inset-top)))] pb-[calc(var(--spacing-2)+var(--dock-bottom-inset,env(safe-area-inset-bottom)))]",
				compact && "max-h-[inherit] p-[var(--spacing-2)]",
				searchFirst && "gap-[var(--spacing-1)] pt-[calc(6px*var(--ui-scale))]",
			)}
		>
			<div
				className={cn(
					close && "search-controls flex shrink-0 flex-col gap-[var(--spacing-2)]",
					close && !compact && "order-last",
					searchFirst && "search-first",
				)}
			>
				{!searchFirst && categories}
				<div ref={input} className="flex items-center gap-[var(--spacing-2)]">
					<SearchInput
						aria-label={label}
						placeholder={placeholder}
						value={query}
						onChange={(e) => onQuery(e.target.value)}
						fieldSize={close && !compact ? "lg" : "md"}
						className={cn(
							"flex-1",
							close && "[&_input::-webkit-search-cancel-button]:hidden",
							close && !searchFirst && "glass-control",
						)}
						trailing={
							close &&
							query && (
								<IconButton
									size="sm"
									aria-label={t("messages.clearSearch")}
									onMouseDown={(e) => e.preventDefault()}
									onClick={() => {
										onQuery("");
										focusSearch();
									}}
								>
									<X
										size={ICON_SIZE.md}
										className="rounded-full bg-[var(--color-text-tertiary)] text-[var(--color-bg-surface)] p-0.5"
										aria-hidden
									/>
								</IconButton>
							)
						}
					/>
					{extra}
					{close && (
						<IconButton
							className={searchFirst ? "w-[calc(29px*var(--ui-scale))]!" : "glass-control size-[var(--control-lg)]!"}
							aria-label={t("app.close")}
							onClick={close}
						>
							<X size={ICON_SIZE.lg} aria-hidden />
						</IconButton>
					)}
				</div>
				{searchFirst && categories}
			</div>
			{beforeList}
			<div
				ref={list}
				key={listKey}
				className={cn(
					close && "min-h-0 overflow-y-auto overscroll-contain",
					close && !compact && "flex-1 pb-[var(--spacing-3)]",
					compact && show && "min-h-[min(11rem,30dvh)]",
					searchFirst && "max-h-[22.25rem]",
				)}
			>
				{children}
			</div>
		</div>
	);
}
