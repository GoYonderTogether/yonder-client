import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { MENU_ITEM, MENU_SURFACE } from "../menu/menu.tsx";
import { Field, type FieldSize, InputFrame } from "./field.tsx";
import { Listbox, type ListboxOption } from "./listbox.tsx";

export interface SelectFieldProps {
	inline?: boolean;
	id?: string;
	label: string;
	requiredMark?: boolean | undefined;
	value: string;
	options: readonly ListboxOption[];
	onChange: (value: string) => void;
	hint?: ReactNode;
	error?: ReactNode;
	disabled?: boolean;
	fieldSize?: FieldSize;
	side?: "top" | "bottom";
}

export function SelectField({
	inline,
	id,
	side = "bottom",
	label,
	requiredMark,
	value,
	options,
	onChange,
	hint,
	error,
	disabled,
	fieldSize,
}: SelectFieldProps) {
	const generated = useId();
	const fieldId = id ?? generated;
	const picker = (
		<Listbox
			side={side}
			id={fieldId}
			label={label}
			value={value}
			options={options}
			onChange={onChange}
			disabled={disabled}
			invalid={Boolean(error)}
			describedBy={hint || error ? `${fieldId}-hint` : undefined}
			className={inline ? "h-[var(--control-md)] max-w-full justify-self-start" : "h-full flex-1"}
			triggerClassName={
				inline ? "w-full disabled:cursor-default! disabled:[&>svg]:hidden" : "w-full px-[var(--spacing-4)]"
			}
		/>
	);
	return (
		<Field inline={inline} label={label} hint={hint} error={error} htmlFor={fieldId} requiredMark={requiredMark}>
			{inline ? (
				picker
			) : (
				<InputFrame picker fieldSize={fieldSize} invalid={Boolean(error)} disabled={disabled}>
					{picker}
				</InputFrame>
			)}
		</Field>
	);
}

export function MultiSelectField<Value extends string>({
	label,
	options,
	selected,
	disabled,
	onChange,
}: {
	label: string;
	options: readonly Value[];
	selected: readonly Value[];
	disabled: boolean;
	onChange: (values: Value[]) => void;
}) {
	const id = useId();
	const chosenId = `${id}-chosen`;
	const [open, setOpen] = useState(false);
	useEffect(() => {
		if (disabled) setOpen(false);
	}, [disabled]);
	return (
		<Field label={label} htmlFor={id}>
			<DropdownMenu.Root open={open && !disabled} onOpenChange={setOpen} modal={false}>
				<InputFrame disabled={disabled} focused={open && !disabled} picker multiline>
					<DropdownMenu.Trigger
						id={id}
						type="button"
						disabled={disabled}
						aria-label={label}
						aria-describedby={selected.length ? chosenId : undefined}
						className="flex min-h-[var(--control-md)] w-full min-w-0 items-center gap-[var(--spacing-2)] px-[var(--spacing-4)] py-[var(--spacing-1)] text-body text-[var(--color-text-primary)] outline-none disabled:cursor-not-allowed"
					>
						<span id={chosenId} className="flex min-w-0 flex-wrap items-center gap-[var(--spacing-1)]">
							{selected.length ? (
								selected.map((option) => (
									<span
										key={option}
										className="rounded-[var(--radius-control-sm)] bg-[var(--color-bg-selected)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-caption"
									>
										{option}
									</span>
								))
							) : (
								<span aria-hidden="true" className="text-[var(--color-text-tertiary)]">
									—
								</span>
							)}
						</span>
						<ChevronDown size={16} aria-hidden="true" className="shrink-0" />
					</DropdownMenu.Trigger>
				</InputFrame>
				<DropdownMenu.Portal>
					<DropdownMenu.Content
						aria-label={label}
						align="start"
						collisionPadding={8}
						sideOffset={4}
						className={`${MENU_SURFACE} z-[var(--z-popover)] w-[var(--radix-dropdown-menu-trigger-width)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-auto`}
						onKeyDown={(event) => {
							if (event.key === "Tab") {
								setOpen(false);
							}
						}}
					>
						{options.map((option) => (
							<DropdownMenu.CheckboxItem
								key={option}
								checked={selected.includes(option)}
								onSelect={(event) => event.preventDefault()}
								onCheckedChange={(checked) =>
									onChange(options.filter((each) => (each === option ? checked : selected.includes(each))))
								}
								className={`${MENU_ITEM} text-[var(--color-text-primary)] data-[highlighted]:bg-[var(--color-bg-hover)]`}
							>
								<span aria-hidden="true" className="grid size-[var(--icon-sm)] shrink-0 place-items-center">
									<DropdownMenu.ItemIndicator>
										<Check size={16} />
									</DropdownMenu.ItemIndicator>
								</span>
								{option}
							</DropdownMenu.CheckboxItem>
						))}
					</DropdownMenu.Content>
				</DropdownMenu.Portal>
			</DropdownMenu.Root>
		</Field>
	);
}
