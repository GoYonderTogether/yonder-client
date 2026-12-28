import { Button, ListGroup, ListSwitch, LoadingRow } from "@yonder/ui-components";
import { usePrivacy, useUpdatePrivacy } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { memberFailureText } from "../profile/failure.ts";

const SWITCHES = ["searchable", "cardForUsers", "cardPublicLink"] as const;
type SwitchId = (typeof SWITCHES)[number];

/**
 * The three switches of 19 第四节 and nothing else. Each one saves on its own: the switch moves as
 * soon as it is touched and the whole settings object replaces the cache; if the save fails the
 * switch goes back and the row says why, so it never shows a state the server does not have.
 */
export function PrivacySwitches() {
	const { t } = useTranslation();
	const settings = usePrivacy();
	if (settings.isLoading) return <LoadingRow label={t("app.loading")} />;
	if (!settings.data) {
		return (
			<div className="flex flex-col gap-[var(--spacing-2)] px-[var(--spacing-4)] py-[var(--spacing-3)]">
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{memberFailureText(settings.error, t)}
				</p>
				<Button variant="link" size="sm" className="self-start" onClick={() => void settings.refetch()}>
					{t("app.retry")}
				</Button>
			</div>
		);
	}

	const values = settings.data;
	return (
		<ListGroup>
			{SWITCHES.map((key) => (
				<PrivacySwitch key={key} field={key} checked={values[key]} />
			))}
		</ListGroup>
	);
}

// Each mutation observer owns one field. A second switch cannot drop the first save's callback.
function PrivacySwitch({ field, checked }: { field: SwitchId; checked: boolean }) {
	const { t } = useTranslation();
	const update = useUpdatePrivacy();
	const [draft, setDraft] = useState<boolean>();
	const [error, setError] = useState("");
	return (
		<ListSwitch
			title={t(`members.privacy.${field}`)}
			checked={draft ?? checked}
			busy={draft !== undefined}
			error={error}
			onChange={(value) => {
				setDraft(value);
				setError("");
				update.mutate(
					{ [field]: value },
					{
						onSuccess: () => setDraft(undefined),
						onError: (failure) => {
							setDraft(undefined);
							setError(memberFailureText(failure, t));
						},
					},
				);
			}}
		/>
	);
}
