import { botRoleProblem } from "@yonder/chat-model";
import type { Member } from "@yonder/protocol";
import { Button, cn, FormFooter, FormSection, TextField } from "@yonder/ui-components";
import { useContactActions } from "@yonder/ui-data";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BotAvatarPicker } from "./bot-avatar-picker.tsx";
import { BOT_NAME_MAX, randomBotName } from "./bot-defaults.ts";
import { describeBotError } from "./bot-error.ts";
import { useBotAvatarDraft } from "./use-bot-avatar-draft.ts";

export interface BotFormProps {
	/** `create` names a new Bot and opens its chat; `edit` changes an existing one in place. */
	mode: "create" | "edit";
	/** The Bot being edited; required in edit mode. */
	bot?: Member | undefined;
	onCreated?: (conversationId: string) => void;
	onSaved?: () => void;
	/**
	 * A dedicated settings page: the form has one save button, and leaving
	 * the page (back) is how the user cancels (docs/settings-forms.md).
	 */
	settings?: boolean;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

/** The setup, chat and settings flows share the same Bot profile fields and mutations. */
export function BotForm({ mode, bot, onCreated, onSaved, settings: settingsPage, onDirtyChange }: BotFormProps) {
	const { t, i18n } = useTranslation();
	const { createBot } = useContactActions();
	const [name, setName] = useState(() =>
		mode === "create" ? randomBotName(i18n.resolvedLanguage ?? "en") : (bot?.displayName ?? ""),
	);
	// Keep the Bot if creation succeeded but its picture still needs to be retried.
	const existing = bot ?? createBot.data?.bot;
	const avatar = useBotAvatarDraft(existing);
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [roleDraft, setRoleDraft] = useState<string | null>(null);

	// Another tab renamed the same Bot while this form was open; the field follows the server.
	const storedName = bot?.displayName;
	useEffect(() => {
		if (mode === "edit" && storedName) setName(storedName);
	}, [mode, storedName]);

	const trimmed = name.trim();
	const tooLong = [...trimmed].length > BOT_NAME_MAX;
	const valid = trimmed.length > 0 && !tooLong;
	const settings = mode === "edit" && Boolean(settingsPage);
	const Fields = settings ? FormSection : Fragment;
	/**
	 * The duty note belongs to naming a Bot, not only to its settings page: the create flow offers it
	 * too, so a new Bot starts with the same note its settings would hold. A bare edit (the setup
	 * page, not the settings page) still hides it — that screen is changing a name, not a profile.
	 */
	const showRole = mode === "create" || settings;
	const storedRole = existing?.botRoleLabel ?? "";
	const roleInput = roleDraft ?? storedRole;
	const role = roleInput.trim();
	const roleProblem = botRoleProblem(roleInput);
	const roleError = roleProblem === "length" ? t("bots.roleTooLong") : roleProblem ? t("bots.roleControls") : null;
	const roleChanged = Boolean(showRole && role !== storedRole);
	const renamed = trimmed !== existing?.displayName;
	const changed = renamed || roleChanged || avatar.changed;
	useEffect(() => {
		onDirtyChange?.(changed);
	}, [changed, onDirtyChange]);
	const shuffle = () => setName(randomBotName(i18n.resolvedLanguage ?? "en"));

	async function submit() {
		if (saving || (settings && !changed)) return;
		if (!valid) {
			setError(tooLong ? t("bots.nameTooLong") : t("bots.nameRequired"));
			return;
		}
		if (roleError) return;
		setError(null);
		setSaving(true);
		let creating = false;
		try {
			let created = createBot.data;
			if (mode === "create" && !created) {
				creating = true;
				created = await createBot.mutateAsync({
					displayName: trimmed,
					...(avatar.value.color ? { avatarColor: avatar.value.color } : {}),
					...(role ? { botRoleLabel: role } : {}),
				});
				creating = false;
				await avatar.save({}, created.bot);
			} else if (existing) {
				await avatar.save({
					...(renamed ? { displayName: trimmed } : {}),
					...(roleChanged ? { botRoleLabel: role || null } : {}),
				});
				setRoleDraft(null);
			} else return;
			if (created) {
				onCreated?.(created.conversation.id);
				return;
			}
			onDirtyChange?.(false);
			onSaved?.();
		} catch (failure) {
			setError(
				creating
					? describeBotError(failure, t, "bots.createFailed")
					: failure instanceof Error
						? failure.message
						: t("bots.saveFailed"),
			);
		} finally {
			setSaving(false);
		}
	}

	return (
		<form
			className={cn(
				"flex flex-col",
				settings ? "gap-[var(--spacing-4)]" : "gap-[var(--spacing-6)] p-[var(--spacing-6)]",
			)}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<Fields>
				<BotAvatarPicker
					name={trimmed}
					value={avatar.value}
					onSelectColor={(color) => {
						setError(null);
						avatar.onSelectColor(color);
					}}
					onSelectFile={(file) => {
						setError(null);
						avatar.onSelectFile(file);
					}}
					disabled={saving}
					{...(mode === "create" ? { onShuffle: shuffle } : {})}
				/>
				<TextField
					label={t("bots.name")}
					value={name}
					onChange={(event) => setName(event.target.value)}
					maxLength={BOT_NAME_MAX}
					placeholder={t("bots.namePlaceholder")}
					required
					disabled={saving}
					{...(tooLong ? { error: t("bots.nameTooLong") } : {})}
				/>
				{showRole ? (
					<TextField
						label={t("bots.roleLabel")}
						hint={t("bots.rolePrivate")}
						value={roleInput}
						onChange={(event) => setRoleDraft(event.target.value)}
						disabled={saving}
						error={roleError}
					/>
				) : null}
			</Fields>
			{error ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
			{settings ? (
				<FormFooter>
					<Button type="submit" variant="primary" loading={saving} disabled={!valid || !!roleError || !changed}>
						{t("bots.saveProfile")}
					</Button>
				</FormFooter>
			) : (
				<Button type="submit" variant="primary" block loading={saving} disabled={!valid || !!roleError}>
					{t(mode === "create" ? "bots.create" : "bots.save")}
				</Button>
			)}
		</form>
	);
}
