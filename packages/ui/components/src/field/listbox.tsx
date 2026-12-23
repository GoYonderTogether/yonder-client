import { autoUpdate, flip, offset, shift, size, useFloating } from "@floating-ui/react-dom";
import { ChevronDown } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../cn.ts";
import { MENU_SURFACE, MenuSurface } from "../menu/menu.tsx";

export function PickerChevron({ open }: { open: boolean }) {
	return (
		<ChevronDown
			aria-hidden="true"
			className={cn(
				"size-[var(--icon-sm)] shrink-0 text-[var(--color-text-secondary)] transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
				open && "rotate-180",
			)}
		/>
	);
}

export interface ListboxOption {
	value: string;
	label: string;
}

/** Static menu panel: the shared menu surface, at least as wide as its trigger. */
export function Popover({ children, side = "bottom" }: { children: ReactNode; side?: "top" | "bottom" }) {
	return (
		<MenuSurface side={side} className="min-w-full">
			{children}
		</MenuSurface>
	);
}

export interface ListboxProps {
	inline?: boolean | undefined;
	label: string;
	value: string;
	options: readonly ListboxOption[];
	onChange: (value: string) => void;
	disabled?: boolean | undefined;
	id?: string;
	invalid?: boolean | undefined;
	describedBy?: string | undefined;
	className?: string;
	side?: "top" | "bottom";
	triggerClassName?: string;
	children?: ReactNode;
}

/** A small anchored picker. The opened list owns focus; Escape returns it to the trigger. */
export function Listbox({
	inline,
	side = "bottom",
	label,
	value,
	options,
	onChange,
	disabled,
	id,
	invalid,
	describedBy,
	className,
	triggerClassName,
	children,
}: ListboxProps) {
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const items = useRef<(HTMLButtonElement | null)[]>([]);
	const listId = useId();
	const { refs, floatingStyles } = useFloating({
		placement: side === "top" ? "top-start" : "bottom-start",
		whileElementsMounted: autoUpdate,
		middleware: [
			offset(4),
			flip({ padding: 8 }),
			shift({ padding: 8 }),
			size({
				padding: 8,
				apply({ rects, availableWidth, availableHeight, elements }) {
					Object.assign(elements.floating.style, {
						minWidth: `${Math.min(rects.reference.width, Math.max(0, availableWidth))}px`,
						maxWidth: `${Math.max(0, availableWidth)}px`,
						maxHeight: `${Math.max(0, availableHeight)}px`,
					});
				},
			}),
		],
	});
	useEffect(() => {
		if (disabled) setOpen(false);
	}, [disabled]);
	const selected = options.find((option) => option.value === value);

	useEffect(() => {
		if (!open) return;
		const outside = (event: Event) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("focusin", outside);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("focusin", outside);
		};
	}, [open]);

	useEffect(() => {
		if (open && !disabled) items.current[active]?.focus();
	}, [open, active, disabled]);

	function close() {
		setOpen(false);
		trigger.current?.focus();
	}

	function show() {
		setActive(
			Math.max(
				0,
				options.findIndex((option) => option.value === value),
			),
		);
		setOpen(true);
	}

	function select(index: number) {
		const option = options[index];
		if (option) onChange(option.value);
		close();
	}
	function onKeyDown(event: KeyboardEvent<HTMLElement>) {
		if (event.key === "Tab" && open) {
			setOpen(false);
			trigger.current?.focus();
			return;
		}
		if (event.key === "Escape" && open) {
			event.preventDefault();
			event.stopPropagation();
			close();
		} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			if (!open) show();
			else if (options.length)
				setActive((active + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
		} else if (open && event.key === "Home") {
			event.preventDefault();
			setActive(0);
		} else if (open && event.key === "End") {
			event.preventDefault();
			setActive(options.length - 1);
		} else if (open && event.key === "Enter") {
			event.preventDefault();
			select(active);
		}
	}

	return (
		<div ref={root} className={cn("relative min-w-0", className)}>
			<button
				ref={(node) => {
					trigger.current = node;
					refs.setReference(node);
				}}
				id={id}
				type="button"
				disabled={disabled}
				aria-label={`${label}: ${selected?.label ?? value}`}
				aria-haspopup="listbox"
				aria-expanded={open && !disabled}
				aria-invalid={invalid || undefined}
				aria-describedby={describedBy}
				aria-controls={open && !disabled ? listId : undefined}
				onClick={() => (open ? close() : show())}
				onKeyDown={onKeyDown}
				className={cn(
					"inline-flex h-full min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] text-body text-[var(--color-text-primary)]",
					"enabled:cursor-pointer disabled:cursor-not-allowed transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
					"focus-visible:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
					inline
						? "w-[calc(100%+2*var(--spacing-1))] justify-between px-[var(--spacing-1)] -mx-[var(--spacing-1)] enabled:hover:bg-[var(--color-bg-hover)] enabled:active:bg-[var(--color-bg-active)]"
						: "max-w-full enabled:hover:bg-[var(--color-bg-subtle)]",
					"[[data-input-frame]_&]:focus-visible:outline-none",
					triggerClassName,
				)}
			>
				{children ?? <span className="min-w-0 truncate text-start">{selected?.label ?? value}</span>}
				<PickerChevron open={open} />
			</button>
			{open && !disabled ? (
				<div
					ref={refs.setFloating}
					style={floatingStyles}
					className={cn(MENU_SURFACE, "menu-surface z-[var(--z-popover)] w-max overflow-auto")}
				>
					<div id={listId} role="listbox" aria-label={label} onKeyDown={onKeyDown} className="max-h-60 overflow-auto">
						{options.map((option, index) => (
							<button
								key={option.value}
								ref={(node) => {
									items.current[index] = node;
								}}
								type="button"
								role="option"
								aria-selected={option.value === value}
								tabIndex={index === active ? 0 : -1}
								onClick={() => select(index)}
								onFocus={() => setActive(index)}
								className="block w-full cursor-pointer transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)] active:bg-[var(--color-bg-active)] [overflow-wrap:anywhere] rounded-[var(--radius-control-sm)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-start text-body text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] focus-visible:bg-[var(--color-bg-hover)] aria-selected:bg-[var(--color-bg-selected)] aria-selected:hover:bg-[var(--color-bg-selected)] aria-selected:focus-visible:bg-[var(--color-bg-selected)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
							>
								{option.label}
							</button>
						))}
					</div>
				</div>
			) : null}
		</div>
	);
}
