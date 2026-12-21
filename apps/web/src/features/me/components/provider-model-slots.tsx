import {
	Button,
	IconButton,
	MultiSelectField,
	Switch,
	TextAreaField,
	TextField,
	TextInput,
} from "@yonder/ui-components";
import { ChevronDown, Download, ListChecks, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { EFFORT_LEVELS, type ModelSlot, newSlot } from "./provider-model-slots.ts";

type SlotResult = { ok: boolean; message: string } | undefined;

/** Keep common edits on one line. The parent owns every field, so folding never loses a draft. */
function ModelSlotRow({
	slot,
	disabled,
	removable,
	busy,
	loading,
	result,
	onChange,
	onRemove,
	onTest,
}: {
	slot: ModelSlot;
	disabled: boolean;
	removable: boolean;
	busy: boolean;
	loading: boolean;
	result: SlotResult;
	onChange: (patch: Partial<ModelSlot>) => void;
	onRemove: () => void;
	onTest: () => void;
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const panel = useId();
	const off = slot.enabled === false;
	const model = slot.id.trim();
	const name = slot.name.trim() || model;
	return (
		<fieldset
			className="min-w-0 border-t border-[var(--color-border-subtle)]"
			aria-label={name || t("models.slotModelId")}
		>
			<div className="flex min-h-[var(--control-md)] min-w-0 items-center gap-[var(--spacing-2)]">
				<TextInput
					className="flex-1 rounded-none! bg-transparent! px-0! focus-within:outline-none! focus-within:shadow-[inset_0_-1px_var(--color-accent)]"
					aria-label={t("models.slotModelId")}
					placeholder={t("models.slotModelId")}
					title={model || t("models.slotModelIdHint")}
					value={slot.id}
					onChange={(event) => onChange({ id: event.target.value })}
					autoComplete="off"
					autoCapitalize="none"
					spellCheck={false}
					disabled={disabled}
					required
				/>
				<Switch
					aria-label={t("models.slotEnabled", { name })}
					title={off ? t("models.slotDisabledHint") : t("models.slotEnabledHint")}
					checked={!off}
					disabled={disabled}
					onChange={(event) => onChange({ enabled: event.target.checked })}
				/>
				<IconButton
					size="sm"
					aria-label={t("models.advanced")}
					title={t("models.advanced")}
					aria-expanded={expanded}
					aria-controls={expanded ? panel : undefined}
					onClick={() => setExpanded(!expanded)}
				>
					<ChevronDown size={16} aria-hidden="true" className={expanded ? "rotate-180" : undefined} />
				</IconButton>
			</div>
			{result ? (
				<span
					role={result.ok ? "status" : "alert"}
					className={`mt-[var(--spacing-1)] block min-w-0 break-words text-caption ${result.ok ? "text-[var(--color-success)]" : "text-[var(--color-danger)]"}`}
				>
					{result.message || t(result.ok ? "models.testPassed" : "models.testFailed")}
				</span>
			) : null}
			{expanded ? (
				<div id={panel} className="@container flex min-w-0 flex-col gap-[var(--spacing-3)] py-[var(--spacing-3)]">
					<div className="flex items-center justify-between gap-[var(--spacing-2)]">
						<Button
							type="button"
							size="sm"
							variant="secondary"
							loading={loading}
							disabled={disabled || busy || !model}
							onClick={onTest}
						>
							{t("models.testSlot")}
						</Button>
						{removable ? (
							<Button
								size="sm"
								variant="ghost"
								className="text-[var(--color-danger)]!"
								disabled={disabled}
								onClick={onRemove}
							>
								<Trash2 size={16} aria-hidden="true" />
								{t("models.removeSlot")}
							</Button>
						) : null}
					</div>
					<div className="grid min-w-0 gap-[var(--spacing-2)] @md:grid-cols-3">
						<TextField
							label={t("models.slotName")}
							value={slot.name}
							onChange={(event) => onChange({ name: event.target.value })}
							placeholder={t("models.slotNameHint")}
							disabled={disabled}
						/>
						<TextField
							label={t("models.slotContext")}
							inputMode="text"
							value={slot.contextLength}
							onChange={(event) => onChange({ contextLength: event.target.value })}
							placeholder={t("models.slotContextHint")}
							disabled={disabled}
						/>
						<TextField
							label={t("models.slotMaxOutput")}
							inputMode="text"
							value={slot.maxOutput}
							onChange={(event) => onChange({ maxOutput: event.target.value })}
							placeholder={t("models.slotMaxOutputHint")}
							disabled={disabled}
						/>
					</div>
					<MultiSelectField
						label={t("models.slotEfforts")}
						options={EFFORT_LEVELS}
						selected={slot.efforts}
						disabled={disabled}
						onChange={(efforts) => onChange({ efforts })}
					/>
					<TextAreaField
						label={t("models.slotNote")}
						value={slot.note}
						onChange={(event) => onChange({ note: event.target.value })}
						placeholder={t("models.slotNoteHint")}
						maxLength={500}
						disabled={disabled}
					/>
				</div>
			) : null}
		</fieldset>
	);
}

export function ProviderModelSlots({
	slots,
	available,
	disabled,
	errorOf,
	onChange,
	onTest,
	testing,
	onFetch,
	onOpenPicker,
	fetching,
	canFetch,
}: {
	slots: readonly ModelSlot[];
	available: readonly string[];
	disabled: boolean;
	errorOf: (key: string) => SlotResult;
	onChange: (slots: ModelSlot[]) => void;
	onTest: (slot: ModelSlot) => void;
	testing: string | null;
	onFetch: () => void;
	onOpenPicker: () => void;
	fetching: boolean;
	canFetch: boolean;
}) {
	const { t } = useTranslation();
	const hasModels = available.length > 0;
	return (
		<div className="min-w-0">
			<div className="flex min-h-[var(--control-md)] items-center justify-between gap-[var(--spacing-2)]">
				<Button
					type="button"
					size="sm"
					variant="link"
					disabled={disabled}
					onClick={() => onChange([...slots, newSlot()])}
				>
					<Plus size={16} aria-hidden="true" />
					{t("models.addSlot")}
				</Button>
				<Button
					type="button"
					variant="link"
					size="sm"
					loading={fetching}
					disabled={disabled || !canFetch}
					onClick={hasModels ? onOpenPicker : onFetch}
				>
					{hasModels ? <ListChecks size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
					{hasModels ? t("models.picker.title") : t("models.fetchModels")}
				</Button>
			</div>
			{slots.map((slot) => (
				<ModelSlotRow
					key={slot.key}
					slot={slot}
					disabled={disabled}
					removable={slots.length > 1}
					busy={testing !== null}
					loading={testing === slot.key}
					result={errorOf(slot.key)}
					onChange={(patch) => onChange(slots.map((each) => (each.key === slot.key ? { ...each, ...patch } : each)))}
					onRemove={() => onChange(slots.filter((each) => each.key !== slot.key))}
					onTest={() => onTest(slot)}
				/>
			))}
		</div>
	);
}
