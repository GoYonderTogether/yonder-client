import { Button, Field, FormFooter, TextArea } from "@yonder/ui-components";
import { useBotSoul, useSaveBotSoul, useSaveSocialPersona, useSocialPersona } from "@yonder/ui-data";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { memberFailureText } from "../features/members/index.ts";

interface EditorProps {
	label: string;
	value: string;
	hint?: string | undefined;
	maxLength?: number;
	requireContent?: boolean;
	onSaved?: (() => void) | undefined;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
	onSave: (value: string, onSaved: () => void) => void;
	busy: boolean;
	pending: boolean;
	saved: boolean;
	error: string;
}

function SocialEditor({
	label,
	value,
	hint,
	maxLength = 20_000,
	requireContent = false,
	onSaved,
	onDirtyChange,
	onSave,
	busy,
	pending,
	saved,
	error,
}: EditorProps) {
	const { t } = useTranslation();
	const id = useId();
	const [edit, setEdit] = useState<string | null>(null);
	const changed = edit !== null && edit !== value;
	const valid = !requireContent || Boolean(edit?.trim());
	useEffect(() => {
		onDirtyChange?.(changed);
	}, [changed, onDirtyChange]);
	return (
		<form
			className="flex flex-col gap-[var(--spacing-6)]"
			onSubmit={(event) => {
				event.preventDefault();
				if (changed && valid && !busy)
					onSave(edit, () => {
						setEdit(null);
						onDirtyChange?.(false);
						onSaved?.();
					});
			}}
		>
			<Field htmlFor={id} label={label} hint={hint} error={error || undefined}>
				<TextArea
					id={id}
					aria-describedby={hint || error ? `${id}-hint` : undefined}
					invalid={Boolean(error)}
					rows={6}
					maxLength={maxLength}
					value={edit ?? value}
					onChange={(event) => setEdit(event.target.value)}
					disabled={pending}
				/>
			</Field>
			{saved && edit === null ? (
				<p role="status" className="text-caption text-[var(--color-text-secondary)]">
					{t("members.social.saved")}
				</p>
			) : null}
			<FormFooter>
				<Button variant="primary" type="submit" loading={pending} disabled={!changed || !valid || busy}>
					{t("app.save")}
				</Button>
			</FormFooter>
		</form>
	);
}

function SocialLoadFailure({ error, retry }: { error: unknown; retry: () => void }) {
	const { t } = useTranslation();
	return (
		<div className="flex flex-wrap items-center gap-[var(--spacing-3)]">
			<p role="alert" className="text-caption text-[var(--color-danger)]">
				{memberFailureText(error, t) || t("app.loadFailed")}
			</p>
			<Button variant="link" size="sm" onClick={retry}>
				{t("app.retry")}
			</Button>
		</div>
	);
}

interface EditNavigation {
	onSaved?: () => void;
}

export function SocialPersona({
	botId,
	onSaved,
	onDirtyChange,
}: EditNavigation & { botId: string; onDirtyChange?: ((dirty: boolean) => void) | undefined }) {
	const { t } = useTranslation();
	const query = useSocialPersona(botId);
	const save = useSaveSocialPersona(botId);
	if (query.isLoading) return <p role="status">{t("app.loading")}</p>;
	if (!query.data) return <SocialLoadFailure error={query.error} retry={() => void query.refetch()} />;

	return (
		<SocialEditor
			key={botId}
			label={t("members.social.persona")}
			value={query.data.content}
			hint={t("members.social.personaHint")}
			onSaved={onSaved}
			onDirtyChange={onDirtyChange}
			onSave={(content, onSuccess) => save.mutate(content, { onSuccess })}
			busy={save.isPending}
			pending={save.isPending}
			saved={save.isSuccess}
			error={memberFailureText(save.error, t)}
		/>
	);
}

export function BotSoulEditor({
	botId,
	onSaved,
	onDirtyChange,
}: EditNavigation & { botId: string; onDirtyChange?: ((dirty: boolean) => void) | undefined }) {
	const { t } = useTranslation();
	const query = useBotSoul(botId);
	const save = useSaveBotSoul(botId);
	if (query.isLoading) return <p role="status">{t("app.loading")}</p>;
	if (!query.data) return <SocialLoadFailure error={query.error} retry={() => void query.refetch()} />;
	return (
		<SocialEditor
			key={botId}
			label={t("botStatus.soul")}
			value={query.data.content ?? ""}
			maxLength={8_000}
			requireContent
			onSaved={onSaved}
			onDirtyChange={onDirtyChange}
			onSave={(value, onSuccess) => save.mutate(value, { onSuccess })}
			busy={save.isPending}
			pending={save.isPending}
			saved={save.isSuccess}
			error={memberFailureText(save.error, t)}
		/>
	);
}
