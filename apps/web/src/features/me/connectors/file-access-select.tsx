import { Segmented } from "@yonder/ui-components";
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
		<Segmented
			aria-label={t("connectors.fileAccess.name")}
			size="sm"
			disabled={disabled}
			value={value}
			onChange={(next) => onChange(next as FileAccess)}
			options={[
				{ value: "off", label: t("connectors.fileAccess.off") },
				{ value: "read", label: t("connectors.fileAccess.read"), disabled: !canRead },
				{ value: "write", label: t("connectors.fileAccess.write"), disabled: !canWrite },
			]}
		/>
	);
}
