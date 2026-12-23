import { Button, IconButton, TextInput } from "@yonder/ui-components";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

export interface CustomHeaderRow {
	key: string;
	name: string;
	value: string;
}

const MAX_HEADERS = 16;
const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
const HEADER_VALUE = /^[\x20-\x7e]{1,1024}$/;
const RESERVED_HEADERS = new Set([
	"authorization",
	"x-api-key",
	"x-goog-api-key",
	"host",
	"content-length",
	"content-type",
	"transfer-encoding",
	"connection",
	"accept",
	"anthropic-version",
	"proxy-authorization",
]);

let rowSequence = 0;

export function newHeaderRow(name = "", value = ""): CustomHeaderRow {
	rowSequence += 1;
	return { key: `hdr-${rowSequence}`, name, value };
}

export function parseCustomHeaders(rows: readonly CustomHeaderRow[]): {
	headers: Record<string, string>;
	invalid: boolean;
} {
	const headers: Record<string, string> = {};
	const seen = new Set<string>();
	for (const row of rows) {
		const name = row.name.trim();
		const value = row.value.trim();
		if (!name && !value) continue;
		const lower = name.toLowerCase();
		if (
			!name ||
			!value ||
			!HEADER_TOKEN.test(name) ||
			!HEADER_VALUE.test(value) ||
			RESERVED_HEADERS.has(lower) ||
			seen.has(lower)
		) {
			return { headers: {}, invalid: true };
		}
		seen.add(lower);
		headers[name] = value;
	}
	if (Object.keys(headers).length > MAX_HEADERS) return { headers: {}, invalid: true };
	return { headers, invalid: false };
}

const headerInput =
	"min-w-0 flex-1 rounded-none! bg-transparent! px-0! focus-within:outline-none! focus-within:shadow-[inset_0_-1px_var(--color-accent)]";

export function ProviderCustomHeaders({
	rows,
	disabled,
	onChange,
}: {
	rows: readonly CustomHeaderRow[];
	disabled?: boolean | undefined;
	onChange: (next: CustomHeaderRow[]) => void;
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const panelId = useId();
	const configuredCount = rows.filter((row) => row.name.trim() || row.value.trim()).length;

	return (
		<div className="min-w-0">
			<button
				type="button"
				aria-expanded={expanded}
				aria-controls={expanded ? panelId : undefined}
				disabled={disabled}
				onClick={() => setExpanded(!expanded)}
				className="flex min-h-[var(--control-md)] w-full min-w-0 items-center justify-between gap-[var(--spacing-2)] text-left text-caption text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
			>
				<span className="inline-flex items-center gap-[var(--spacing-2)]">
					<span>{t("models.advanced")}</span>
					{configuredCount > 0 ? <span className="text-[var(--color-text-tertiary)]">{configuredCount}</span> : null}
				</span>
				<ChevronDown size={16} aria-hidden="true" className={expanded ? "rotate-180" : undefined} />
			</button>
			{expanded ? (
				<div
					id={panelId}
					className="flex min-w-0 flex-col gap-[var(--spacing-2)] pb-[var(--spacing-3)] pt-[var(--spacing-1)]"
				>
					<div className="flex items-start justify-between gap-[var(--spacing-2)]">
						<div className="min-w-0">
							<p className="text-caption font-medium text-[var(--color-text-primary)]">{t("models.customHeaders")}</p>
							<p className="text-caption text-[var(--color-text-tertiary)]">{t("models.customHeadersHint")}</p>
						</div>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							disabled={disabled || rows.length >= MAX_HEADERS}
							onClick={() => onChange([...rows, newHeaderRow()])}
						>
							<Plus size={14} aria-hidden="true" />
							{t("models.addHeader")}
						</Button>
					</div>
					{rows.length > 0 ? (
						<div className="flex min-w-0 flex-col gap-[var(--spacing-2)]">
							{rows.map((row, index) => (
								<div key={row.key} className="flex min-w-0 items-center gap-[var(--spacing-2)]">
									<TextInput
										className={headerInput}
										aria-label={t("models.headerName")}
										placeholder="X-Realm"
										value={row.name}
										autoComplete="off"
										autoCapitalize="none"
										spellCheck={false}
										disabled={disabled}
										onChange={(event) => {
											const next = rows.slice();
											next[index] = { ...row, name: event.target.value };
											onChange(next);
										}}
									/>
									<TextInput
										className={headerInput}
										aria-label={t("models.headerValue")}
										placeholder={t("models.headerValue")}
										value={row.value}
										autoComplete="off"
										autoCapitalize="none"
										spellCheck={false}
										disabled={disabled}
										onChange={(event) => {
											const next = rows.slice();
											next[index] = { ...row, value: event.target.value };
											onChange(next);
										}}
									/>
									<IconButton
										size="sm"
										aria-label={t("models.removeHeader")}
										title={t("models.removeHeader")}
										disabled={disabled}
										onClick={() => onChange(rows.filter((item) => item.key !== row.key))}
									>
										<Trash2 size={14} aria-hidden="true" />
									</IconButton>
								</div>
							))}
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
