import { Checkbox } from "@yonder/ui-components";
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
	const description = useId();
	return (
		<li data-list-row="">
			<Checkbox
				className={checked ? "interaction-card-choice interaction-card-choice-selected" : "interaction-card-choice"}
				aria-label={title}
				aria-describedby={subtitle ? description : undefined}
				checked={checked}
				disabled={disabled}
				onChange={onSelect}
			>
				{title}
				{subtitle && (
					<span id={description} className="block font-normal text-[var(--color-text-secondary)]">
						{subtitle}
					</span>
				)}
			</Checkbox>
		</li>
	);
}
