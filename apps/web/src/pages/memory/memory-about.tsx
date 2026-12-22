import { Card, EmptyState, Segmented } from "@yonder/ui-components";
import { useMemoryFile } from "@yonder/ui-data";
import { PageFrame } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileQuoteHost } from "../../app/reading-source.tsx";
import { useOpenMemoryFile } from "./memory-file-detail.tsx";
import { MemoryMarkdown } from "./memory-markdown.tsx";
import { MemoryError, MemoryLoading } from "./memory-status.tsx";
import { ABOUT_PATHS } from "./memory-view.ts";

const FACETS = ["memory.impression", "memory.recent", "memory.profile"] as const;

function ProfileFile({ path }: { path: (typeof ABOUT_PATHS)[number] }) {
	const { t } = useTranslation();
	const openFile = useOpenMemoryFile();
	const file = useMemoryFile(path);
	if (file.isPending) return <MemoryLoading />;
	if (file.error) return <MemoryError error={file.error} retry={() => void file.refetch()} />;
	return (file.data.content ?? "").trim() ? (
		<Card>
			<article className="memory-about-document">
				<MemoryMarkdown file={file.data} onOpen={openFile} />
			</article>
		</Card>
	) : (
		<EmptyState title={t("memory.noContent")} />
	);
}

export function MemoryAbout() {
	const { t } = useTranslation();
	const [path, setPath] = useState<(typeof ABOUT_PATHS)[number]>(ABOUT_PATHS[0]);
	return (
		<PageFrame title={<h1 className="sr-only">{t("memory.aboutAiTitle")}</h1>} action={<FileQuoteHost />}>
			<div className="memory-view-switcher">
				<Segmented
					size="page"
					aria-label={t("memory.aboutAiTitle")}
					options={ABOUT_PATHS.map((value, index) => ({ value, label: t(FACETS[index] ?? FACETS[0]) }))}
					value={path}
					onChange={(value) => setPath(ABOUT_PATHS.find((candidate) => candidate === value) ?? ABOUT_PATHS[0])}
				/>
			</div>
			<ProfileFile key={path} path={path} />
		</PageFrame>
	);
}
