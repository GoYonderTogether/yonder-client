import { Button, TextInput } from "@yonder/ui-components";
import { usePerson, useRenameItemSession } from "@yonder/ui-data";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductReference } from "./product-reference.tsx";
import { RecordingInlineText } from "./recording-reference.tsx";

export function ItemSessionTitle({ id, title, canRename }: { id: string; title: string; canRename: boolean }) {
	const { t } = useTranslation();
	const person = usePerson();
	const rename = useRenameItemSession(person?.id);
	const [draft, setDraft] = useState<string>();
	const form = useRef<HTMLFormElement>(null);
	const titleRow = useRef<HTMLDivElement>(null);
	const restoreFocus = useRef(false);
	const composing = useRef(false);
	const editing = canRename && draft !== undefined;
	const start = () => {
		rename.reset();
		composing.current = false;
		setDraft(title);
	};
	const finish = () => {
		setDraft(undefined);
		restoreFocus.current = true;
	};
	useEffect(() => {
		if (!canRename) setDraft(undefined);
	}, [canRename]);
	useEffect(() => {
		if (editing) form.current?.querySelector("input")?.focus();
		else if (restoreFocus.current) {
			restoreFocus.current = false;
			titleRow.current?.querySelector<HTMLButtonElement>("[data-rename], [data-fallback]")?.focus();
		}
	}, [editing]);
	const next = draft?.trim().replace(/\s+/g, " ");
	const canSave = canRename && next && next !== title && Array.from(next).length <= 100;
	if (editing) {
		return (
			<form
				ref={form}
				className="flex min-w-0 flex-col gap-[var(--spacing-1)]"
				onSubmit={(event) => {
					event.preventDefault();
					if (canSave && !composing.current && !rename.isPending)
						rename.mutate({ id, title: next }, { onSuccess: finish });
				}}
			>
				<div className="flex min-w-0 items-center gap-[var(--spacing-1)]">
					<TextInput
						fieldSize="sm"
						className="flex-1"
						value={draft}
						aria-label={t("meetingRecorder.archiveRename")}
						disabled={rename.isPending}
						onCompositionStart={() => {
							composing.current = true;
						}}
						onCompositionEnd={() => {
							composing.current = false;
						}}
						onKeyDown={(event) => {
							if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
								if (event.key === "Enter") event.preventDefault();
								return;
							}
							if (event.key === "Escape") {
								event.preventDefault();
								event.stopPropagation();
								finish();
							}
						}}
						onChange={(event) => setDraft(event.currentTarget.value)}
					/>
					<Button size="sm" type="submit" className="shrink-0" loading={rename.isPending} disabled={!canSave}>
						{t("app.save")}
					</Button>
					<Button size="sm" variant="link" className="shrink-0" disabled={rename.isPending} onClick={finish}>
						{t("app.cancel")}
					</Button>
				</div>
				{rename.isError ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("meetingRecorder.archiveRenameFailed")}
					</p>
				) : null}
			</form>
		);
	}
	return (
		<div ref={titleRow} className="group/title flex min-w-0 items-center">
			<h1
				className="flex min-w-0 items-center gap-[var(--spacing-1)] text-h3 font-semibold [&_.message-content]:shrink-0"
				title={title}
				aria-label={canRename && !title.includes("](") ? title : undefined}
			>
				<RecordingInlineText
					text={title}
					renderChat={(href, label) => (
						<span className="message-content">
							<ProductReference href={href} label={label} />
						</span>
					)}
					renderText={(part) =>
						canRename && part.trim() ? (
							<button
								type="button"
								data-rename
								className="cursor-pointer truncate text-start"
								aria-label={part === title ? `${t("meetingRecorder.archiveRename")} · ${part}` : undefined}
								onClick={start}
							>
								{part}
							</button>
						) : (
							<span className="truncate">{part}</span>
						)
					}
				/>
			</h1>
			{canRename && title.includes("](") ? (
				<button
					type="button"
					data-fallback
					className="shrink-0 text-caption text-[var(--color-accent)] group-has-[[data-rename]]/title:hidden"
					onClick={start}
				>
					{t("meetingRecorder.archiveRename")}
				</button>
			) : null}
		</div>
	);
}
