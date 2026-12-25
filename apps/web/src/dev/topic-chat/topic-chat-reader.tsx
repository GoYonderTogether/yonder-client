import { ArrowLeft, ChevronRight, MessageSquareQuote } from "lucide-react";
import { useState } from "react";
import type { DeliverableDoc, SourceQuote } from "./topic-chat-data.ts";

export function TopicChatReader({
	topicTitle,
	doc,
	onBack,
	onQuoteSection,
}: {
	topicTitle: string;
	doc: DeliverableDoc;
	onBack: () => void;
	onQuoteSection: (label: string, text: string) => void;
}) {
	const [openSource, setOpenSource] = useState<SourceQuote | null>(null);

	return (
		<div className="tc-reader" data-topic-reader>
			<div className="tc-reader-bar">
				<button type="button" className="tc-icon-link" onClick={onBack}>
					<ArrowLeft size={16} aria-hidden />
					<span>返回对话</span>
				</button>
				<span className="tc-reader-meta">
					v{doc.version} · 更新于 {doc.updatedAt}
				</span>
			</div>
			<article className="tc-reader-body">
				<p className="tc-reader-kicker">{topicTitle}</p>
				<h3 className="tc-reader-title">{doc.filename}</h3>
				<p className="tc-reader-summary">{doc.summary}</p>
				<div className="tc-reader-sections">
					{doc.sections.map((section) => (
						<section key={section.id} className="tc-reader-section">
							<div className="tc-reader-section-head">
								<h4>{section.heading}</h4>
								<button
									type="button"
									className="tc-quote-action"
									onClick={() => onQuoteSection(section.heading, section.body)}
								>
									<MessageSquareQuote size={14} aria-hidden />
									<span>提修改</span>
								</button>
							</div>
							<p className="tc-reader-paragraph">
								{section.body}
								{section.source ? (
									<>
										{" "}
										<button
											type="button"
											className="tc-source-link"
											aria-expanded={openSource?.id === section.source.id}
											onClick={() =>
												setOpenSource((current) =>
													current?.id === section.source?.id ? null : (section.source ?? null),
												)
											}
										>
											{section.source.label}
											<ChevronRight size={13} aria-hidden />
										</button>
									</>
								) : null}
							</p>
							{section.source && openSource?.id === section.source.id ? (
								<div className="tc-source-popover" data-source-popover>
									<div className="tc-source-popover-meta">
										<strong>{section.source.origin}</strong>
										<span>{section.source.at}</span>
									</div>
									<p>{section.source.excerpt}</p>
								</div>
							) : null}
						</section>
					))}
				</div>
			</article>
		</div>
	);
}
