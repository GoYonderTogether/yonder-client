import { Switch } from "@yonder/ui-components";
import { useId } from "react";

export function PermissionChoice({
	title,
	subtitle,
	checked,
	disabled,
	onSelect,
}: {
	title: string;
	subtitle?: string;
	checked: boolean;
	disabled: boolean;
	onSelect: () => void;
}) {
	const id = useId();
	const description = `${id}-description`;
	return (
		<li data-list-row="">
			<label
				htmlFor={id}
				className="flex cursor-pointer items-center gap-[var(--spacing-3)] px-[var(--spacing-3)] py-[var(--spacing-2)]"
			>
				<span className="min-w-0 flex-1">
					{title}
					{subtitle && (
						<span id={description} className="block text-caption font-normal text-[var(--color-text-secondary)]">
							{subtitle}
						</span>
					)}
				</span>
				<Switch
					id={id}
					aria-label={title}
					aria-describedby={subtitle ? description : undefined}
					checked={checked}
					disabled={disabled}
					onChange={onSelect}
				/>
			</label>
		</li>
	);
}
