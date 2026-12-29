import { Button, Field, FormSection, ListGroup, ListRow, TextInput } from "@yonder/ui-components";
import { useChangeHandle, useMe } from "@yonder/ui-data";
import { AtSign } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { describeAccountFailure, type Translate } from "./account-failure.ts";

const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString() : "");

/**
 * The private ID, in 账号与安全. The first change has no waiting time and later ones wait 30
 * days; the server owns that rule and answers it in `handleChange`, so the form only shows what the
 * server says is allowed and never counts days itself.
 */
export function HandleEditor() {
	const { t } = useTranslation();
	const me = useMe();
	const change = useChangeHandle();
	const [editing, setEditing] = useState(false);
	const [value, setValue] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [saved, setSaved] = useState<string | null>(null);

	const handleChange = me.data?.handleChange;
	const current = me.data?.member.handle ?? "";

	if (!editing) {
		return (
			<ListGroup footer={saved}>
				<ListRow
					leading={<AtSign aria-hidden />}
					title={t("me.handle.title")}
					disabled={!current}
					chevron
					onClick={() => {
						setValue(current);
						setError(null);
						setSaved(null);
						setEditing(true);
					}}
				/>
			</ListGroup>
		);
	}
	return (
		<FormSection>
			<form
				className="flex flex-col gap-[var(--spacing-3)]"
				onSubmit={(event) => {
					event.preventDefault();
					setError(null);
					if (!handleChange?.canChange) return;
					change.mutate(value.trim().toLowerCase(), {
						onSuccess: () => {
							setEditing(false);
							setSaved(t("me.handle.saved"));
						},
						onError: (failure) => setError(describeAccountFailure(failure, t as unknown as Translate).text),
					});
				}}
			>
				<Field
					label={t("me.handle.title")}
					htmlFor="new-handle"
					hint={
						handleChange?.canChange
							? t("me.handle.hint")
							: handleChange?.nextChangeAt
								? t("me.handle.nextChange", { date: date(handleChange.nextChangeAt) })
								: undefined
					}
					error={error ?? undefined}
				>
					<TextInput
						id="new-handle"
						readOnly={!handleChange?.canChange}
						value={value}
						onChange={(event) => setValue(event.target.value)}
						placeholder={t("me.handle.placeholder")}
						autoComplete="off"
						autoCapitalize="none"
						spellCheck={false}
						invalid={Boolean(error)}
					/>
				</Field>
				<div className="flex gap-[var(--spacing-2)]">
					<Button type="button" variant="secondary" onClick={() => setEditing(false)}>
						{t(handleChange?.canChange ? "app.cancel" : "app.close")}
					</Button>
					{handleChange?.canChange && (
						<Button type="submit" loading={change.isPending} disabled={value.trim() === "" || value.trim() === current}>
							{t("me.handle.save")}
						</Button>
					)}
				</div>
			</form>
		</FormSection>
	);
}
