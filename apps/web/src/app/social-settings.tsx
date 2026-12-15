import { Button, Field, FormFooter, TextArea } from "@yonder/ui-components";
import { useBotSoul, useSaveBotSoul } from "@yonder/ui-data";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { memberFailureText } from "../features/members/index.ts";

interface BotSoulProps {
	botId: string;
	onSaved?: () => void;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

export function BotSoulEditor(props: BotSoulProps) {
	const { t } = useTranslation();
	const query = useBotSoul(props.botId);
	if (query.isLoading) return <p role="status">{t("app.loading")}</p>;
	if (!query.data)
		return (
			<div className="flex flex-wrap items-center gap-[var(--spacing-3)]">
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{memberFailureText(query.error, t) || t("app.loadFailed")}
				</p>
				<Button variant="link" size="sm" onClick={() => void query.refetch()}>
					{t("app.retry")}
				</Button>
			</div>
		);
	return <Preferences key={props.botId} {...props} value={query.data.content ?? ""} />;
}

function Preferences({ botId, value, onSaved, onDirtyChange }: BotSoulProps & { value: string }) {
	const { t } = useTranslation();
	const id = useId();
	const save = useSaveBotSoul(botId);
	const [edit, setEdit] = useState<string | null>(null);
	const changed = edit !== null && edit !== value && Boolean(value || edit.trim());
	const reset = changed && !edit.trim();
	useEffect(() => {
		onDirtyChange?.(changed);
	}, [changed, onDirtyChange]);
	return (
		<form
			className="flex flex-col gap-[var(--spacing-3)]"
			onSubmit={(event) => {
				event.preventDefault();
				if (!changed || save.isPending) return;
				save.mutate(reset ? "" : edit, {
					onSuccess: () => {
						setEdit(null);
						onDirtyChange?.(false);
						onSaved?.();
					},
				});
			}}
		>
			<Field
				htmlFor={id}
				label={t("botStatus.myPreferences")}
				error={memberFailureText(save.error, t) || undefined}
				action={
					value && !changed ? (
						<Button variant="link" type="button" size="sm" disabled={save.isPending} onClick={() => setEdit("")}>
							{t("botStatus.reset")}
						</Button>
					) : undefined
				}
			>
				<TextArea
					id={id}
					aria-describedby={save.error ? `${id}-hint` : undefined}
					invalid={Boolean(save.error)}
					rows={8}
					placeholder={t("botStatus.example")}
					maxLength={8000}
					value={edit ?? value}
					onChange={(e) => setEdit(e.target.value)}
					disabled={save.isPending}
				/>
			</Field>
			{changed && (
				<FormFooter>
					<Button type="button" disabled={save.isPending} onClick={() => setEdit(null)}>
						{t("app.cancel")}
					</Button>
					<Button variant="primary" type="submit" loading={save.isPending}>
						{reset ? t("botStatus.confirmReset") : t("app.save")}
					</Button>
				</FormFooter>
			)}
		</form>
	);
}
