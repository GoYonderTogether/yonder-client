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
	return (
		<img
			className="file-type-icon block shrink-0 object-contain"
			data-file-type={type}
			src={fileIcons[type]}
			width={size}
			height={size}
			alt=""
			aria-hidden
			draggable={false}
		/>
	);
}
