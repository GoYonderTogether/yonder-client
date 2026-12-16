import { InteractionCardActions } from "@yonder/chat-presentation";
import { isSettingId, SETTINGS_CATALOG, type SettingId } from "@yonder/protocol";
import { Button, InlineError, ListGroup, ListOption, LoadingRow } from "@yonder/ui-components";
import {
	useConversations,
	useData,
	useLocalePreference,
	useNotificationPreferences,
	useTheme,
	useUpdateNotificationPreferences,
} from "@yonder/ui-data";
import { STYLE_CHOICES, THEME_CHOICES } from "@yonder/ui-tokens";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ConversationNotificationSettings } from "../app/conversation-notification-settings.tsx";
import { DesktopCloseBehavior } from "../app/desktop-close-behavior.tsx";
import { SoundSwitch } from "../app/notification-settings.tsx";
import { messageSoundAvailable, messageSoundEnabled, setMessageSoundEnabled } from "../lib/message-sound.ts";

type Actions = { disabled: boolean; skip: ReactNode; onApplied: () => void };
type Props = Actions & { setting: SettingId; botId?: string | undefined; deviceId?: string | undefined };

export function settingPath(setting: SettingId, botId?: string) {
	if (!isSettingId(setting)) return null;
	const target = SETTINGS_CATALOG[setting];
	if (target.mode !== "panel") return null;
	if (target.path.includes(":bot") && (!botId || botId === "." || botId === "..")) {
		return target.path.startsWith("channels/") ? "/me/channels" : "/me/bots";
	}
	return `/me/${target.path.replace(":bot", () => encodeURIComponent(botId ?? ""))}`;
}

export function SettingAction({ setting, botId, deviceId, ...actions }: Props) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const path = settingPath(setting, botId);
	if (path) {
		const target = SETTINGS_CATALOG[setting];
		const state = {
			tabLocation: location.pathname,
			...("connectorId" in target ? { connectorId: target.connectorId, connectorDeviceId: deviceId } : {}),
		};
		return (
			<InteractionCardActions as="div">
				{actions.skip}
				<Button
					variant="primary"
					disabled={actions.disabled}
					onClick={() => {
						navigate(path, { state });
						actions.onApplied();
					}}
				>
					{t("questionCards.openSettings")}
				</Button>
			</InteractionCardActions>
		);
	}
	if (setting === "notification-mute" || setting === "desktop-close" || setting === "notification-sound")
		return <SwitchSetting setting={setting} {...actions} />;
	if (setting === "notification-preview") return <Preview {...actions} />;
	if (setting === "theme" || setting === "style" || setting === "language")
		return <Appearance key={setting} setting={setting} {...actions} />;
	return null;
}

function Appearance({ setting, ...actions }: Actions & { setting: "theme" | "style" | "language" }) {
	const theme = useTheme();
	const language = useLocalePreference();
	const { t } = useTranslation();
	if (setting === "theme")
		return (
			<Choices
				{...actions}
				options={THEME_CHOICES}
				current={theme.choice}
				label={(value) => t(`common.theme.${value}`)}
				save={theme.setChoice}
			/>
		);
	if (setting === "style")
		return (
			<Choices
				{...actions}
				options={STYLE_CHOICES}
				current={theme.style}
				label={(value) => t(`common.style.${value}`)}
				save={theme.setStyle}
			/>
		);
	return (
		<Choices
			{...actions}
			options={["zh-CN", "en"] as const}
			current={language.locale}
			label={(value) => t(value === "en" ? "common.locale.en" : "common.locale.zhCN")}
			save={language.setLocale}
		/>
	);
}

function Preview(actions: Actions) {
	const { t } = useTranslation();
	const prefs = useNotificationPreferences();
	const update = useUpdateNotificationPreferences();
	if (!prefs.data)
		return (
			<>
				{prefs.isError ? (
					<InlineError>{t("notifications.contentFailed")}</InlineError>
				) : (
					<LoadingRow label={t("app.loading")} />
				)}
				<InteractionCardActions as="div">
					{actions.skip}
					{prefs.isError ? (
						<Button onClick={() => void prefs.refetch()} disabled={actions.disabled || prefs.isFetching}>
							{t("app.retry")}
						</Button>
					) : null}
				</InteractionCardActions>
			</>
		);
	const { configured, content, version } = prefs.data;
	return (
		<Choices
			{...actions}
			options={["inside", "full", "hidden"] as const}
			current={configured === false ? "inside" : content}
			label={(value) => t(`notifications.preview.${value}`)}
			save={async (mode) => {
				try {
					await update.mutateAsync({
						version,
						content: mode === "full" ? "full" : "hidden",
						...(mode === "inside" ? { configured: false as const } : {}),
					});
				} catch (error) {
					void prefs.refetch();
					throw error;
				}
			}}
		/>
	);
}

function Choices<T extends string>({
	options,
	current,
	label,
	save,
	disabled,
	skip,
	onApplied,
}: Actions & {
	options: readonly T[];
	current: T;
	label: (value: T) => string;
	save: (value: T) => void | Promise<void>;
}) {
	const { t } = useTranslation();
	const id = useId();
	const [draft, setDraft] = useState<T>();
	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState(false);
	async function apply() {
		if (disabled || saving || !draft) return;
		setSaving(true);
		setFailed(false);
		try {
			await save(draft);
		} catch {
			setFailed(true);
			return;
		} finally {
			setSaving(false);
		}
		onApplied();
	}
	return (
		<>
			<ListGroup>
				{options.map((option) => (
					<ListOption
						key={option}
						name={id}
						value={option}
						checked={(draft ?? current) === option}
						title={label(option)}
						disabled={disabled || saving}
						onSelect={() => setDraft(option)}
					/>
				))}
			</ListGroup>
			{failed ? <InlineError>{t("questionCards.saveFailed")}</InlineError> : null}
			<InteractionCardActions as="div">
				{!saving && skip}
				<Button variant="primary" loading={saving} disabled={disabled || saving || !draft} onClick={() => void apply()}>
					{t("questionCards.applySettings")}
				</Button>
			</InteractionCardActions>
		</>
	);
}

function SwitchSetting({ setting, disabled, onApplied, skip }: Props) {
	const { t } = useTranslation();
	const [busy, onBusy] = useState(false);
	const controls = { disabled, onApplied, onBusy };
	return (
		<>
			{setting === "desktop-close" ? (
				<DesktopCloseBehavior {...controls} unavailable={<p role="status">{t("questionCards.needsDesktop")}</p>} />
			) : setting === "notification-mute" ? (
				<PrimaryMute {...controls} />
			) : (
				<SoundSetting disabled={disabled} onApplied={onApplied} />
			)}
			{!busy && <InteractionCardActions as="div">{skip}</InteractionCardActions>}
		</>
	);
}

function PrimaryMute(controls: Pick<Actions, "disabled" | "onApplied"> & { onBusy: (value: boolean) => void }) {
	const { t } = useTranslation();
	const chats = useConversations();
	const chat = chats.data?.items.find((item) => item.isPrimary && !item.closedReason);
	if (!chat)
		return chats.isLoading ? (
			<LoadingRow label={t("app.loading")} />
		) : (
			<InlineError>{t("messages.muteFailed")}</InlineError>
		);
	return (
		<ConversationNotificationSettings
			key={chat.id}
			id={chat.id}
			title={t("bots.mainLabel")}
			muted={Boolean(chat.muted)}
			{...controls}
		/>
	);
}

function SoundSetting({ disabled, onApplied }: Pick<Actions, "disabled" | "onApplied">) {
	const { t } = useTranslation();
	const { storage } = useData();
	const [failed, setFailed] = useState(false);
	if (!messageSoundAvailable()) return <p role="status">{t("questionCards.systemSound")}</p>;
	return (
		<>
			<SoundSwitch
				disabled={disabled}
				soundOn={messageSoundEnabled(storage)}
				onChange={(value) => {
					try {
						setMessageSoundEnabled(storage, value);
						if (messageSoundEnabled(storage) !== value) return setFailed(true);
					} catch {
						return setFailed(true);
					}
					setFailed(false);
					onApplied();
				}}
			/>
			{failed && <InlineError>{t("questionCards.saveFailed")}</InlineError>}
		</>
	);
}
