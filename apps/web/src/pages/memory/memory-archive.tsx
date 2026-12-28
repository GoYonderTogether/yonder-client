import { FolderGlyph, ListGroup, ListRow } from "@yonder/ui-components";
import { useMemoryFiles, useMemoryFolders } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Archive } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMinute } from "./memory-format.ts";
import {
	archivedEntries,
	archivedFolderName,
	memoryFileRoute,
	memoryFolderNames,
	memoryFolderRoute,
} from "./memory-view.ts";
import { relativeTime } from "./memory-who.ts";
import { useMemoryNavigation } from "./use-memory-navigation.ts";

/**
 * 「已归档」 under every other memory group (WAVE2 2026-11-25 §2): the files the owner put away,
 * folded until they are wanted and gone entirely when nothing is archived. Its folders are the ones
 * the files came from, so a note keeps the path it had before `/archive/`; opening one shows it
 * read-only on its own page.
 */
export function ArchivedGroup() {
	const { t, i18n } = useTranslation();
	const now = useMinute();
	const navigate = useMemoryNavigation();
	const query = useMemoryFiles();
	const folders = useMemoryFolders();
	const folderName = memoryFolderNames(folders.data?.items ?? []);
	const [open, setOpen] = useState(false);
	const entries = archivedEntries(query.data?.items ?? []);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	if (!entries.folders.length && !entries.files.length) return null;
	return (
		<ListGroup>
			<ListRow
				title={folderName("/archive")}
				leading={<Archive size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
				aria-expanded={open}
				chevron
				className="aria-expanded:[&>svg]:rotate-90 [&>svg]:motion-safe:transition-transform"
				onClick={() => setOpen(!open)}
			/>
			{open
				? entries.folders.map((folder) => (
						<ListRow
							key={`folder:${folder}`}
							title={archivedFolderName(folder, folderName)}
							leading={<FolderGlyph size={ICON_SIZE.md} aria-hidden />}
							chevron
							onClick={() => navigate(memoryFolderRoute("archived", folder))}
						/>
					))
				: null}
			{open
				? entries.files.map((file) => (
						<ListRow
							key={file.path}
							title={file.title || file.path.split("/").at(-1)}
							subtitle={relativeTime(file.updatedAt, now, locale, t("memory.justNow"))}
							onClick={() => navigate(memoryFileRoute(file.path))}
						/>
					))
				: null}
		</ListGroup>
	);
}
