import {
	BookOpen,
	CalendarDays,
	Captions,
	File,
	FileArchive,
	FileAudio,
	FileAxis3D,
	FileBraces,
	FileChartColumn,
	FileCode,
	FileCog,
	FileDatabase,
	FileDiff,
	FileDigit,
	FileImage,
	FilePenLine,
	FileSpreadsheet,
	FileTerminal,
	FileText,
	FileType,
	FileType2,
	FileUser,
	FileVideo,
	Folder,
	Mail,
	MapPinned,
} from "lucide-react";

const icons = {
	directory: Folder,
	pdf: FileType,
	word: FilePenLine,
	spreadsheet: FileSpreadsheet,
	slides: FileChartColumn,
	video: FileVideo,
	audio: FileAudio,
	image: FileImage,
	text: FileText,
	book: BookOpen,
	archive: FileArchive,
	font: FileType2,
	model: FileAxis3D,
	map: MapPinned,
	subtitle: Captions,
	code: FileCode,
	script: FileTerminal,
	diff: FileDiff,
	config: FileCog,
	data: FileBraces,
	database: FileDatabase,
	binary: FileDigit,
	email: Mail,
	contact: FileUser,
	calendar: CalendarDays,
	generic: File,
};

export type FileTypeKind = keyof typeof icons;

// A directory listing often has no MIME. Never fetch an original just to decorate its row.
export function fileType(filename: string, mediaType = ""): FileTypeKind {
	const name = filename.toLowerCase();
	const mime = (mediaType.split(";", 1)[0] ?? "").trim().toLowerCase();
	if (mime === "inode/directory") return "directory";
	if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
	if (/\.(docx?|docm|odt|rtf|pages)$/.test(name) || /msword|wordprocessingml|opendocument\.text|\/rtf$/.test(mime))
		return "word";
	if (
		/\.(xlsx?|xlsm|csv|tsv|ods|numbers)$/.test(name) ||
		/spreadsheet|ms-excel|text\/(csv|tab-separated-values)/.test(mime)
	)
		return "spreadsheet";
	if (/\.(pptx?|pptm|odp|key)$/.test(name) || /presentation|powerpoint/.test(mime)) return "slides";
	if (mime.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv|avi|wmv|3gp|mpe?g|m2ts|flv|ogv)$/.test(name))
		return "video";
	if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac|opus|aac|aiff?|wma|caf|amr)$/.test(name)) return "audio";
	if (
		mime.startsWith("image/") ||
		/\.(png|jpe?g|jp2|gif|webp|bmp|avif|heic|heif|svgz?|tiff?|ico|icns|psd|eps|exr|hdr|tga|p[bpg]m|dng|raw|ai)$/.test(
			name,
		)
	)
		return "image";
	if (/\.(epub|mobi|azw3?|cb[rz])$/.test(name) || mime === "application/epub+zip") return "book";
	if (
		/\.(zip|7z|rar|tar|tgz|gz|bz2?|xz|zst|jar|apk|ipa|dmg|iso)$/.test(name) ||
		/\/(zip|gzip|x-7z-compressed|x-tar|vnd\.rar)$/.test(mime)
	)
		return "archive";
	if (/\.(ttf|otf|ttc|woff2?)$/.test(name) || mime.startsWith("font/")) return "font";
	if (/\.(obj|glb|gltf|stl|usd[acz]?|ply|blend|x3d|dxf|fbx|tscn)$/.test(name) || mime.startsWith("model/"))
		return "model";
	if (/\.(geojson|gpx|km[zl])$/.test(name) || mime === "application/geo+json") return "map";
	if (/\.(srt|vtt|ass|ssa|lrc|sub)$/.test(name) || mime === "text/vtt") return "subtitle";
	if (/\.(eml|msg|mbox)$/.test(name) || mime === "message/rfc822") return "email";
	if (/\.vcf$/.test(name) || mime === "text/vcard") return "contact";
	if (/\.ics$/.test(name) || mime === "text/calendar") return "calendar";
	if (/\.(db|sqlite3?|sql|dump)$/.test(name) || /sqlite|\/sql$/.test(mime)) return "database";
	if (/\.(sh|bash|zsh|fish|ps1|bat|cmd)$/.test(name)) return "script";
	if (/\.(diff|patch)$/.test(name)) return "diff";
	if (/\.(ini|conf|toml|ya?ml|plist|properties|lock|mod|sum|in|cmake|gradle|env)$/.test(name)) return "config";
	if (/\.(json[cl5]?|ndjson|xml|rss|map)$/.test(name) || /[+/](json|xml)$/.test(mime)) return "data";
	if (
		/\.(tsx?|[cm]?jsx?|py|c|h|cc|[ch]pp|cs|mm?|java|kts?|go|rs|rb|php|swift|css|less|scss|vue|x?html?|ipynb|gd|glsl|hlsl|metal|lua|proto|dart)$/.test(
			name,
		) ||
		/\/(java|type)script$/.test(mime)
	)
		return "code";
	if (/\.(wasm|dat|exe|dylib|dll|so)$/.test(name)) return "binary";
	if (
		mime.startsWith("text/") ||
		/\.(txt|text|mdx?|markdown|log|org|rst|tex|bib|bak)$/.test(name) ||
		/^(readme|license|changelog)$/i.test(name)
	)
		return "text";
	return "generic";
}

export function FileTypeIcon({
	file,
	size = 30,
}: {
	file: { name: string; mimeType?: string | undefined; type?: string | undefined };
	size?: number;
}) {
	const type = file.type === "directory" ? "directory" : fileType(file.name, file.mimeType);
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
