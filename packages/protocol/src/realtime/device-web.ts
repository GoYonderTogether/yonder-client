/** The requesting device holds the source and all generated files. Only excerpts and local receipts leave it. */
export type DeviceWebReadInput =
	| { action: "search"; query: string; alternative_queries?: string[]; site?: string; since?: string }
	| {
			action: "read" | "video" | "audio" | "frame" | "clip" | "image" | "subtitles" | "comments";
			url: string;
			imageIndex?: number;
			startSeconds?: number;
			endSeconds?: number;
			subtitleLanguage?: string;
			save?: boolean;
			commentPage?: number;
	  };
export type DeviceWebReadResult =
	| { ok: false; code: string }
	| {
			ok: true;
			title: string;
			site: string;
			content: string;
			truncated: boolean;
			url?: string;
			compressed?: boolean;
			availableActions?: string[];
			imageCount?: number;
			durationSeconds?: number;
			subtitleLanguages?: string[];
			hasSubtitles?: boolean;
			commentPage?: number;
			nextCommentPage?: number;
			file?: { name: string; mimeType: string; size: number };
			results?: { title: string; url: string; summary: string; site: string }[];
	  };
