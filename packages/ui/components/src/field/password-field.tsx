import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { IconButton } from "../icon-button/icon-button.tsx";
import { TextInput, type TextInputProps } from "./field.tsx";

export interface PasswordFieldProps extends Omit<TextInputProps, "type" | "trailing"> {
	showLabel: string;
	hideLabel: string;
}

export function PasswordField({ showLabel, hideLabel, disabled, ...props }: PasswordFieldProps) {
	const [visible, setVisible] = useState(false);
	const Icon = visible ? EyeOff : Eye;
	return (
		<TextInput
			{...props}
			disabled={disabled}
			type={visible ? "text" : "password"}
			trailing={
				<IconButton
					size="sm"
					aria-label={visible ? hideLabel : showLabel}
					disabled={disabled}
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => setVisible(!visible)}
					className="shrink-0 text-[var(--color-text-secondary)]! enabled:hover:text-[var(--color-text-primary)]!"
				>
					<Icon className="size-[var(--icon-sm)]" aria-hidden />
				</IconButton>
			}
		/>
	);
}
