import { messageMarkdownOptions } from "@yonder/chat-presentation";
import type { MeetingLiveSummary } from "@yonder/protocol";
import Markdown from "markdown-to-jsx/react";
import { useTranslation } from "react-i18next";

const options = {
	...messageMarkdownOptions,
	forceWrapper: true,
	overrides: { img: () => null, a: "span" },
} satisfies NonNullable<Parameters<typeof Markdown>[0]["options"]>;

/** Ordinary document sections, not interactive cards or a new editor. */
export function MeetingLiveDocument({ summary }: { summary: MeetingLiveSummary }) {
	const { t } = useTranslation();
	return (
		<article className="meeting-live-document">
			{[...(summary.chapters ?? []), summary].map((chapter, index) => {
				const current = index === (summary.chapters?.length ?? 0);
				const number = current ? null : index;
				return (
					<section key={current ? "current" : index} data-draft-chapter={current ? "current" : index}>
						<h3>
							{chapter.title}
							{current ? <small className="meeting-document-label">{t("meetingRecorder.currentChapter")}</small> : null}
						</h3>
						{chapter.body.split(/\n\s*\n/u).map((paragraph, paragraphIndex) => {
							const changed = summary.changed?.some(
								(item) => item.chapter === number && item.paragraph === paragraphIndex,
							);
							return (
								// biome-ignore lint/suspicious/noArrayIndexKey: the server marks revisions by paragraph position.
								<div key={`${paragraphIndex}:${paragraph}`} data-recent-change={changed || undefined}>
									<Markdown options={options}>{paragraph}</Markdown>
									{changed ? <small>{t("meetingRecorder.draftParagraphUpdated")}</small> : null}
								</div>
							);
						})}
					</section>
				);
			})}
		</article>
	);
}
