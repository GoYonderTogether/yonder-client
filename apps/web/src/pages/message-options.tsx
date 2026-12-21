import { type CardOption, cardOptions, InteractionCard } from "@yonder/chat-presentation";
import type { Attachment } from "@yonder/protocol";
import { Spinner } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ensureDisplayBlob } from "../lib/image-display.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { useAttachmentBlob } from "../preview/use-attachment-blob.ts";
import { MessageContent } from "./message-content.tsx";

export function MessageCardImage({ file }: { file: Attachment }) {
	const { t } = useTranslation();
	const slot = useRef<HTMLSpanElement>(null);
	const { blob, error, load } = useAttachmentBlob(file, "thumb");
	const [image, setImage] = useState<{ original: Blob; display: Blob | null }>();
	const url = useObjectUrl(blob && image?.original === blob ? (image.display ?? undefined) : undefined);
	useEffect(() => {
		if (!slot.current) return;
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			observer.disconnect();
			void load();
		});
		observer.observe(slot.current);
		return () => observer.disconnect();
	}, [load]);
	useEffect(() => {
		if (!blob) return;
		let active = true;
		void ensureDisplayBlob(blob, file.name).then(
			(display) => {
				if (active) setImage({ original: blob, display });
			},
			() => {
				if (active) setImage({ original: blob, display: null });
			},
		);
		return () => {
			active = false;
		};
	}, [blob, file.name]);
	return (
		<span ref={slot} className="message-option-image">
			{url ? (
				<img src={url} alt={file.name} decoding="async" />
			) : (
				<span>{error || image?.display === null ? t("chat.attachmentFailed") : t("app.loading")}</span>
			)}
		</span>
	);
}

export function MessageOptions({
	question,
	preview,
	summary,
	result,
	options,
	images,
	selected,
	pendingId,
	onChoose,
	children,
}: {
	question: string | null;
	/** Markdown the server wants shown before the options, such as the exact things a card will delete. */
	preview?: string | undefined;
	/**
	 * The card's own one-line state, above the question: what stands now, such as 「现在是『普通参与』」.
	 * It is the server's line, so the card explains itself without the Bot repeating it in prose.
	 */
	summary?: string | undefined;
	/** What became of the choice, one line under the options: done, or why it was not. */
	result?: string | undefined;
	options: readonly CardOption[];
	images: (Attachment | undefined)[];
	selected?: string | null | undefined;
	pendingId?: string | undefined;
	onChoose?: ((id: string) => void) | undefined;
	children?: ReactNode;
}) {
	const hasQuestion = Boolean(question?.trim());
	const { rows, className } = cardOptions(options, images, selected);
	const receipt = rows[0]?.chosen || !rows.length;
	const inlineChoice = rows[0]?.chosen && !rows[0].image && !preview && !summary && result;
	const disabled = !onChoose || !!selected || !!pendingId;
	return (
		<section
			className="w-full max-w-[var(--width-form)]"
			aria-label={hasQuestion ? (question ?? undefined) : undefined}
		>
			<InteractionCard
				as="div"
				className={
					inlineChoice
						? "interaction-card-receipt message-option-receipt"
						: receipt
							? "interaction-card-receipt"
							: undefined
				}
				title={hasQuestion && question ? <MessageContent body={question} /> : null}
			>
				{summary?.trim() ? <p className="message-option-card-summary">{summary.trim()}</p> : null}
				{preview ? (
					<div className="message-option-card-preview">
						<MessageContent body={preview} />
					</div>
				) : null}
				{rows.length ? (
					<ul className={className}>
						{rows.map(({ id, label, image: file, chosen }) => {
							const pending = id === pendingId;
							const Indicator = chosen ? Check : ChevronRight;
							return (
								<li key={id}>
									<button
										type="button"
										className={chosen ? "message-option-row message-option-row-chosen" : "message-option-row"}
										aria-label={label}
										aria-current={chosen ? "true" : undefined}
										aria-busy={pending || undefined}
										disabled={disabled}
										onClick={() => onChoose?.(id)}
									>
										<span className="message-option-choice">
											<span>{label}</span>
											{file ? <MessageCardImage key={file.id} file={file} /> : null}
										</span>
										{pending ? (
											<span className="message-option-loading">
												<Spinner size="sm" />
											</span>
										) : chosen || !disabled ? (
											<span className="message-option-indicator" aria-hidden="true">
												<Indicator
													size={ICON_SIZE.sm}
													strokeWidth={chosen ? ICON_STROKE.selected : ICON_STROKE.normal}
												/>
											</span>
										) : null}
									</button>
								</li>
							);
						})}
					</ul>
				) : null}
				{children}
				{result ? (
					<p className="message-option-card-result" role="status">
						{result}
					</p>
				) : null}
			</InteractionCard>
		</section>
	);
}
