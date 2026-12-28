import { messageMarkdownOptions } from "@yonder/chat-presentation";
import type { MeetingLiveSummary } from "@yonder/protocol";
import Markdown from "markdown-to-jsx/react";

const options = {
	...messageMarkdownOptions,
	forceWrapper: true,
	overrides: { img: () => null, a: "span" },
} satisfies NonNullable<Parameters<typeof Markdown>[0]["options"]>;

/** Ordinary document sections, not interactive cards or a new editor. */
export function MeetingLiveDocument({ summary }: { summary: MeetingLiveSummary }) {
	return (
		<article className="meeting-live-document">
			{[...(summary.chapters ?? []), summary].map((chapter, index) => {
				const current = index === (summary.chapters?.length ?? 0);
				const number = current ? null : index;
				return (
					<section key={current ? "current" : index} data-draft-chapter={current ? "current" : index}>
						<h3>{chapter.title}</h3>
						{chapter.body.split(/\n\s*\n/u).map((paragraph, paragraphIndex) => {
							const title = /^\*\*\[(\d{2,3}:\d{2}(?::\d{2})?)\]\s+([^*\n]+)\*\*/u.exec(paragraph);
							const changed = summary.changed?.some(
								(item) => item.chapter === number && item.paragraph === paragraphIndex,
							);
							return (
								// biome-ignore lint/suspicious/noArrayIndexKey: the server marks revisions by paragraph position.
								<div key={`${paragraphIndex}:${paragraph}`} data-recent-change={changed || undefined}>
									{title && (
										<h4>
											<time>{title[1]}</time>
											{title[2]}
										</h4>
									)}
									<Markdown options={options}>
										{title ? paragraph.slice(title[0].length).trimStart() : paragraph}
									</Markdown>
								</div>
							);
						})}
					</section>
				);
			})}
		</article>
	);
}
