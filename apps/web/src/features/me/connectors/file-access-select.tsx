import { useTranslation } from "react-i18next";

export type FileAccess = "off" | "read" | "write";

export function FileAccessSelect({
	value,
	disabled,
	canRead = true,
	canWrite = true,
	onChange,
}: {
	value: FileAccess | "legacy";
	disabled: boolean;
	canRead?: boolean;
	canWrite?: boolean;
	onChange: (value: FileAccess) => void;
}) {
	const { t } = useTranslation();
	return (
		<select
			className="max-w-full min-w-0 rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] [&>option]:bg-[var(--color-bg-surface)] px-2 py-1 text-body disabled:opacity-60"
			aria-label={t("connectors.fileAccess.name")}
			value={value}
			disabled={disabled}
			onChange={(event) => onChange(event.target.value as FileAccess)}
		>
			{value === "legacy" && (
				<option value="legacy" disabled>
					{t("connectors.fileAccess.legacy")}
				</option>
			)}
			<option value="off">{t("connectors.fileAccess.off")}</option>
			<option value="read" disabled={!canRead}>
				{t("connectors.fileAccess.read")}
			</option>
			<option value="write" disabled={!canWrite}>
				{t("connectors.fileAccess.write")}
			</option>
		</select>
	);
}
