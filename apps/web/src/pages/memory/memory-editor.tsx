import type { MemoryFileContent } from "@yonder/protocol";
import { Button, cn, IconButton, TextArea } from "@yonder/ui-components";
import { useMemoryFileActions } from "@yonder/ui-data";
import { Bold, Heading2, List, TextQuote } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatSelection } from "./memory-format-selection.ts";
import { MemoryError } from "./memory-status.tsx";
import { measure } from "./memory-who.ts";

const tools = [
	["formatHeading", Heading2, "## "],
	["formatBold", Bold, "**"],
	["formatList", List, "- "],
	["formatQuote", TextQuote, "> "],
] as const;

/**
 * Editing a file in place. The length limit is real (23 7.5: the `/me` files go into every turn),
 * so the count is shown while typing and Save is off past it, instead of an error after saving.
 */
export function MemoryEditor({
	file,
	onDone,
	onDirtyChange,
}: {
	file: MemoryFileContent;
	onDone: () => void;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const { update } = useMemoryFileActions();
	const [initial] = useState(() => ({ content: file.content, version: file.version }));
	const [content, setContent] = useState(initial.content);
	useEffect(() => {
		onDirtyChange?.(content !== initial.content);
		return () => onDirtyChange?.(false);
	}, [content, initial.content, onDirtyChange]);
	const length = measure(content, file.limit);
	const over = length > file.limit.length;
	const number = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language);
	return (
		<form
			className="flex flex-col gap-[var(--spacing-3)]"
			onSubmit={(event) => {
				event.preventDefault();
				if (over) return;
				update.mutate({ path: file.path, content, expectedVersion: initial.version }, { onSuccess: onDone });
			}}
		>
			<div className="rounded-[var(--radius-control)] border border-[var(--color-border-default)] focus-within:border-[var(--color-accent)]">
				<div className="flex gap-[var(--spacing-1)] border-b border-[var(--color-border-subtle)] p-[var(--spacing-1)]">
					{tools.map(([label, Icon, mark]) => (
						<IconButton
							key={label}
							type="button"
							aria-label={t(`memory.${label}`)}
							title={t(`memory.${label}`)}
							disabled={update.isPending}
							onMouseDown={(event) => event.preventDefault()}
							onClick={(event) => {
								const area = event.currentTarget.form?.elements.namedItem("body");
								if (!(area instanceof HTMLTextAreaElement)) return;
								const range = formatSelection(area.value, area.selectionStart, area.selectionEnd, mark);
								area.focus();
								area.setRangeText(range.text, range.from, range.to, "select");
								area.setSelectionRange(range.start, range.end);
								setContent(area.value);
							}}
						>
							<Icon size={18} aria-hidden />
						</IconButton>
					))}
				</div>
				<TextArea
					name="body"
					className={cn(
						"block resize-none [field-sizing:content] min-h-[min(36dvh,12lh)] max-h-[55dvh]",
						!over && "bg-transparent focus:bg-transparent",
					)}
					aria-label={t("memory.content")}
					value={content}
					rows={12}
					invalid={over}
					disabled={update.isPending}
					autoFocus
					onChange={(event) => setContent(event.target.value)}
				/>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-3)]">
				<span
					aria-live="polite"
					className={cn(
						"text-caption tabular-nums",
						over ? "text-[var(--color-danger)]" : "text-[var(--color-text-tertiary)]",
					)}
				>
					{t("memory.length", { length: number.format(length), limit: number.format(file.limit.length) })}
				</span>
				<div className="flex gap-[var(--spacing-2)]">
					<Button size="sm" disabled={update.isPending} onClick={onDone}>
						{t("app.cancel")}
					</Button>
					<Button size="sm" type="submit" variant="primary" disabled={over} loading={update.isPending}>
						{t("app.save")}
					</Button>
				</div>
			</div>
			{update.error ? <MemoryError error={update.error} /> : null}
		</form>
	);
}
