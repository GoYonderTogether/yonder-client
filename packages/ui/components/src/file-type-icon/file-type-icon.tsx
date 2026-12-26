import { fileType } from "@yonder/chat-model";
import { fileIcons } from "./icons.ts";

export function FileTypeIcon({
	file,
	size = 30,
}: {
	file: { name: string; mimeType?: string | undefined; type?: string | undefined };
	size?: number;
}) {
	const type = file.type === "directory" ? "directory" : fileType(file.name, file.mimeType);
	const Icon = fileIcons[type];
	return (
		<Icon
			className="file-type-icon shrink-0 text-[var(--color-text-secondary)]"
			data-file-type={type}
			size={size}
			aria-hidden
		/>
	);
}
