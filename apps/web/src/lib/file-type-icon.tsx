import {
	File,
	FileAudio,
	FileChartColumn,
	FileImage,
	FilePenLine,
	FileSpreadsheet,
	FileText,
	FileType,
	FileVideo,
} from "lucide-react";

const icons = {
	pdf: FileType,
	word: FilePenLine,
	spreadsheet: FileSpreadsheet,
	slides: FileChartColumn,
	video: FileVideo,
	audio: FileAudio,
	image: FileImage,
	text: FileText,
	generic: File,
};

export function fileType(filename: string, mediaType: string): keyof typeof icons {
	const name = filename.toLowerCase();
	const mime = mediaType.toLowerCase();
	if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
	if (/\.(docx?)$/.test(name) || /msword|wordprocessingml/.test(mime)) return "word";
	if (/\.(xlsx?|csv|ods)$/.test(name) || /spreadsheet|ms-excel|text\/csv/.test(mime)) return "spreadsheet";
	if (/\.(pptx?|odp)$/.test(name) || /presentation|powerpoint/.test(mime)) return "slides";
	if (mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/.test(name)) return "video";
	if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac)$/.test(name)) return "audio";
	if (mime.startsWith("image/")) return "image";
	if (mime.startsWith("text/") || /\.(txt|md|json|log)$/.test(name)) return "text";
	return "generic";
}

export function FileTypeIcon({ file, size = 30 }: { file: { name: string; mimeType: string }; size?: number }) {
	const type = fileType(file.name, file.mimeType);
	const Icon = icons[type];
	return (
		<Icon
			className="file-type-icon shrink-0 text-[var(--color-text-secondary)]"
			data-file-type={type}
			size={size}
			aria-hidden
		/>
	);
}
