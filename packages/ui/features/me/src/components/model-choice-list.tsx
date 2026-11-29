import { ListGroup, ListOption } from "@yonder/ui-components";
import type { ModelChoice } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

/**
 * The one radio list every model setting shares (docs/settings-forms.md): a 「follow」 row, then the
 * platform's models and the person's own providers. The caller decides what "follow" means and what
 * to save; nothing is saved in place, so the page that owns the setting keeps its own notice.
 */
export function ModelChoiceList({
	name,
	followValue,
	followTitle,
	choices,
	value,
	busy = false,
	footer,
	onSelect,
}: {
	/** The radio group's name, unique on the page. */
	name: string;
	/** The row value that means "follow the level above"; usually `""`. */
	followValue: string;
	followTitle: string;
	choices: readonly ModelChoice[];
	value: string;
	busy?: boolean;
	footer?: ReactNode;
	onSelect: (value: string) => void;
}) {
	const { t } = useTranslation();
	return (
		<ListGroup footer={footer}>
			<ListOption
				name={name}
				value={followValue}
				title={followTitle}
				checked={value === followValue}
				disabled={busy}
				onSelect={() => onSelect(followValue)}
			/>
			{choices.map((choice) => (
				<ListOption
					key={choice.id}
					name={name}
					value={choice.id}
					title={choice.name}
					subtitle={
						choice.deviceName
							? t("models.viaDevice", { device: choice.deviceName })
							: choice.usable
								? undefined
								: t("models.notConfigured")
					}
					checked={value === choice.id}
					disabled={!choice.usable || busy}
					onSelect={() => onSelect(choice.id)}
				/>
			))}
		</ListGroup>
	);
}
