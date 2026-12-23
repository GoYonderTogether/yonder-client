import type { ProviderModelMetadata } from "@yonder/protocol";
import { Button, Checkbox, EmptyState, ListGroup, ListOption, SearchInput } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelSlot } from "./provider-model-slots.ts";
import { completeSlots, discoveredSlot } from "./provider-model-slots.ts";

/** Keep manually added models available even when the provider does not list them. */
export function ModelPickerDialog({
	open,
	onClose,
	available,
	metadata,
	slots,
	onApply,
}: {
	open: boolean;
	onClose: () => void;
	/** Model ids the endpoint returned. */
	available: readonly string[];
	/** What the endpoint declared about each model. */
	metadata: Record<string, ProviderModelMetadata>;
	slots: readonly ModelSlot[];
	onApply: (slots: ModelSlot[]) => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const chosen = new Set(slots.map((slot) => slot.id.trim()).filter(Boolean));
	const listed = new Set(available);
	const extra = [...chosen].filter((id) => !listed.has(id));
	const allIds = [...extra, ...available];
	const [draft, setDraft] = useState<Set<string>>(() => new Set(chosen));
	const [query, setQuery] = useState("");
	const [onlySelected, setOnlySelected] = useState(false);
	const byId = useMemo(() => new Map(slots.map((slot) => [slot.id.trim(), slot])), [slots]);
	const matches = (id: string) =>
		(!onlySelected || draft.has(id)) && (!query.trim() || id.toLowerCase().includes(query.trim().toLowerCase()));
	const visible = allIds.filter(matches);
	const selectedCount = allIds.filter((id) => draft.has(id)).length;

	const toggle = (id: string, on: boolean) =>
		setDraft((current) => {
			const next = new Set(current);
			if (on) next.add(id);
			else next.delete(id);
			return next;
		});
	const setAll = (ids: readonly string[], on: boolean) =>
		setDraft((current) => {
			const next = new Set(current);
			for (const id of ids) {
				if (on) next.add(id);
				else next.delete(id);
			}
			return next;
		});
	const apply = () => {
		// A kept row keeps what the person declared; a newly picked one starts from what the endpoint said.
		const next = [
			...slots.filter((slot) => draft.has(slot.id.trim())),
			...available.filter((id) => draft.has(id) && !byId.has(id)).map((id) => discoveredSlot(id, metadata[id])),
		];
		onApply(completeSlots(next));
		onClose();
	};

	return (
		<Overlay
			open={open}
			onClose={onClose}
			title={t("models.picker.title")}
			mode={mode}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
			mobilePresentation="tall-sheet"
			footer={
				<>
					<Button type="button" onClick={onClose}>
						{t("app.cancel")}
					</Button>
					<Button type="button" variant="primary" onClick={apply}>
						{t("models.picker.apply")}
					</Button>
				</>
			}
		>
			<div className="flex min-h-0 flex-col gap-[var(--spacing-3)] px-[var(--spacing-5)] py-[var(--spacing-1)]">
				<div className="flex flex-wrap items-center gap-x-[var(--spacing-4)] gap-y-[var(--spacing-1)]">
					<SearchInput
						className="flex-[1_1_10rem]"
						placeholder={t("models.picker.search")}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
					<div className="ms-auto flex items-center gap-[var(--spacing-4)]">
						<Button
							type="button"
							variant="link"
							size="sm"
							disabled={!visible.length}
							onClick={() => setAll(visible, true)}
						>
							{t("models.picker.selectAll")}
						</Button>
						<Button
							type="button"
							variant="link"
							size="sm"
							disabled={!visible.length}
							onClick={() => setAll(visible, false)}
						>
							{t("models.picker.selectNone")}
						</Button>
					</div>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-2)] text-caption tabular-nums text-[var(--color-text-secondary)]">
					<span role="status">
						{t("models.picker.selectedCount", { selected: selectedCount, total: allIds.length })}
					</span>
					<Checkbox checked={onlySelected} onChange={(event) => setOnlySelected(event.target.checked)}>
						{t("models.picker.onlySelected")}
					</Checkbox>
				</div>
				<div className="max-h-[45dvh] min-h-0 overflow-y-auto overscroll-contain">
					{visible.length === 0 ? (
						<EmptyState variant="inline" title={t("models.picker.empty")} />
					) : (
						<ListGroup>
							{visible.map((id) => (
								<ListOption
									key={id}
									type="checkbox"
									name="models"
									value={id}
									title={id}
									subtitle={listed.has(id) ? undefined : t("models.picker.notInProvider")}
									trailing={summaryOf(metadata[id], t)}
									checked={draft.has(id)}
									onSelect={() => toggle(id, !draft.has(id))}
								/>
							))}
						</ListGroup>
					)}
				</div>
			</div>
		</Overlay>
	);
}

function summaryOf(declared: ProviderModelMetadata | undefined, t: (key: string) => string): string {
	const parts: string[] = [];
	if (declared?.contextLength) parts.push(formatTokens(declared.contextLength));
	if (declared?.efforts?.length) parts.push(t("models.picker.reasoning"));
	return parts.join(" · ");
}

/** 262144 → 256K, 1000000 → 1M: powers of two in 1024s, others in 1000s, three significant digits. */
function formatTokens(tokens: number): string {
	const base = tokens % 1024 === 0 ? 1024 : 1000;
	if (tokens >= base * base) return `${Number((tokens / (base * base)).toPrecision(3))}M`;
	if (tokens >= base) return `${Number((tokens / base).toPrecision(3))}K`;
	return String(tokens);
}
