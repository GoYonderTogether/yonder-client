import { Button } from "@yonder/ui-components";
import {
	findModelChoice,
	type ModelChoice,
	modelChoices,
	useBot,
	useContacts,
	useConversations,
	usePerson,
	useProviders,
} from "@yonder/ui-data";
import { locate } from "@yonder/ui-shell";
import { lazy, type ReactNode, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import type { MeSectionPageProps } from "../features/me/index.ts";
import {
	ChannelSettings,
	ChannelsSection,
	FeishuExternalConversations,
	isMeSection,
	isMessageChannel,
	MeSectionPage,
} from "../features/me/index.ts";
import { SettingsFrame } from "../features/me/views/settings-frame.tsx";
import { BotForm, BotList, BotModelPage, type BotModelSubpage, botConversation } from "../features/members/index.ts";
import { useChatGptProvider } from "../lib/chatgpt-provider-native.ts";
import { BUILD_VERSION } from "../lib/config.ts";
import { useDeviceModelEndpointRegistration } from "../lib/device-model-native.ts";
import { internalErrorPilot, reportProviderAddFailure } from "../lib/internal-errors.ts";
import { useLocalChatGptChoices } from "../lib/local-chatgpt-choices.ts";
import { NotFoundPage } from "../pages/not-found-page.tsx";
import { UpdateControls } from "../updates/controls.tsx";
import { useAskMainBot } from "./ask-main-bot.tsx";
import { BotConversationActions, BotOverviewWithValues } from "./chat-bot-settings.tsx";
import { CheckoutEntry } from "./checkout.tsx";
import { useConnectDevice } from "./connect-device.tsx";

const ConnectDeviceDownloads = lazy(() =>
	import("./connect-device-downloads.tsx").then((m) => ({ default: m.ConnectDeviceDownloads })),
);

import { DesktopBotMcpSetting } from "./desktop-bot-mcp-setting.tsx";
import { DesktopCloseBehavior } from "./desktop-close-behavior.tsx";
import { DeviceDiagnosticsSetting } from "./device-diagnostics-setting.tsx";
import { InternalErrorConsent } from "./internal-error-consent.tsx";
import { MyBotsPage } from "./my-bots-page.tsx";
import { NotificationSettings } from "./notification-settings.tsx";
import { botSettingsPath, channelsSettingsPath } from "./settings-navigation.ts";
import { BotSoulEditor } from "./social-settings.tsx";
import { renderSystemAuthorization } from "./system-authorization.tsx";
import { useHasPassword } from "./use-has-password.ts";
import type { PageNavigationState } from "./use-page-navigation.ts";
import { WechatWebEntry } from "./wechat-web.tsx";

type SettingsRouteProps = {
	path: string;
	legacy: Pick<MeSectionPageProps, "localFiles" | "onModelDirtyChange">;
	onOpen: (path: string, state?: Omit<PageNavigationState, "tabLocation">) => void;
	onBack: (parent: string) => void;
	onBotDirtyChange: (dirty: boolean) => void;
	onBotDeleted: (conversationId: string | undefined) => void;
};

function SettingsPage({
	section,
	title,
	description,
	children,
}: {
	section?: "notifications" | "channels";
	title: string;
	description?: string;
	children: ReactNode;
}) {
	return (
		<SettingsFrame section={section} title={title}>
			<div className="flex flex-col gap-[var(--spacing-4)]">
				{description ? (
					<p className="px-[var(--spacing-1)] text-caption text-[var(--color-text-tertiary)]">{description}</p>
				) : null}
				{children}
			</div>
		</SettingsFrame>
	);
}

export function SettingsRoutePage({ path, legacy, ...props }: SettingsRouteProps) {
	const { t } = useTranslation();
	const location = useLocation();
	const navigate = useNavigate();
	const hasPassword = useHasPassword();
	const registerProviderEndpoint = useDeviceModelEndpointRegistration();
	const chatGptProvider = useChatGptProvider();
	const ask = useAskMainBot();
	const detail = locate(path)?.detail ?? [];
	const [section, page, leaf, extra] = detail;
	const botModelPage = extra === "default" || extra === "subtask" || extra === "allowed" ? extra : undefined;
	const localModels = useLocalChatGptChoices(
		(section === "models" && (page === "default" || page === "subtask" || page?.startsWith("scene-"))) ||
			(!!botModelPage && ((section === "models" && page === "bots") || (section === "bots" && leaf === "model"))),
	);
	const openConnectorPage = (target: string) => props.onOpen(target, { fromConnectorPage: true });
	const connectDevice = useConnectDevice(
		section === "connectors" ? "connectors" : "devices",
		section === "connectors" ? openConnectorPage : props.onOpen,
	);
	if (!isMeSection(section)) return <NotFoundPage />;
	if (section === "notifications") {
		return page ? (
			<NotFoundPage />
		) : (
			<SettingsPage section="notifications" title={t("notifications.title")}>
				<NotificationSettings />
			</SettingsPage>
		);
	}
	if ((section === "devices" || section === "connectors") && page === "connect" && !leaf) {
		return (
			<SettingsPage title={t("me.devices.add")}>
				<Suspense fallback={null}>
					<ConnectDeviceDownloads />
				</Suspense>
			</SettingsPage>
		);
	}
	if (section === "bots") {
		if (extra && (leaf !== "model" || !botModelPage || detail.length !== 4)) return <NotFoundPage />;
		return page ? (
			<BotSettingsPage botId={page} leaf={leaf} modelPage={botModelPage} localModels={localModels} {...props} />
		) : (
			<MyBotsPage onChat={props.onBack} onOpen={(id) => props.onOpen(botSettingsPath(id))} />
		);
	}
	if (section === "models" && page === "bots") {
		if (extra && (!botModelPage || detail.length !== 4)) return <NotFoundPage />;
		return leaf ? (
			<BotSettingsPage
				botId={leaf}
				leaf="model"
				modelBase={`/me/models/bots/${encodeURIComponent(leaf)}`}
				modelPage={botModelPage}
				localModels={localModels}
				{...props}
			/>
		) : (
			<BotModelDirectory onOpen={(id) => props.onOpen(`/me/models/bots/${encodeURIComponent(id)}`)} />
		);
	}
	if (section === "channels") {
		const botId = new URLSearchParams(location.search).get("bot") ?? undefined;
		const state = location.state as PageNavigationState | null;
		if (botId && ((page === "external" && !leaf) || (page === "feishu" && leaf === "external" && detail.length <= 4))) {
			return (
				<FeishuExternalConversations
					botId={botId}
					chatId={extra}
					onOpen={(id) =>
						props.onOpen(`/me/channels/feishu/external/${encodeURIComponent(id)}${location.search}`, state ?? undefined)
					}
				/>
			);
		}
		if (botId && isMessageChannel(page) && !leaf) {
			return (
				<SettingsPage title={t(`channels.${page}`)}>
					<ChannelSettings
						key={`${botId}:${page}`}
						botId={botId}
						provider={page}
						{...(page === "feishu" && {
							onOpenExternal: () => props.onOpen(channelsSettingsPath(botId, "external"), state ?? undefined),
						})}
					/>
				</SettingsPage>
			);
		}
		return page ? (
			<NotFoundPage />
		) : (
			<SettingsPage section="channels" title={t("channels.title")}>
				<ChannelsSection
					selectedBotId={botId}
					onSelectBot={(botId) => navigate(channelsSettingsPath(botId), { replace: true, state })}
					onOpenChannel={(botId, channel) =>
						props.onOpen(channelsSettingsPath(botId, channel), {
							...state,
							channelParentPath: `${location.pathname}${location.search}`,
						})
					}
				/>
			</SettingsPage>
		);
	}
	return (
		<MeSectionPage
			{...legacy}
			appVersion={BUILD_VERSION}
			aboutUpdate={<UpdateControls />}
			generalExtra={
				<>
					<DesktopCloseBehavior />
					<DesktopBotMcpSetting />
					<DeviceDiagnosticsSetting />
					<InternalErrorConsent />
				</>
			}
			wechatLink={<WechatWebEntry mode="link" />}
			checkoutEntry={<CheckoutEntry />}
			renderDeviceAction={renderSystemAuthorization}
			registerProviderEndpoint={registerProviderEndpoint}
			chatGptProvider={chatGptProvider}
			localModels={localModels}
			onProviderAddFailure={internalErrorPilot() ? reportProviderAddFailure : undefined}
			renderChangePassword={(onDone) => (
				<PasswordSetupForm mode={hasPassword ? "change" : "set"} onDone={onDone} onSkip={onDone} showHeading={false} />
			)}
			section={section}
			onManageApps={(connectorDeviceId) =>
				props.onOpen("/me/connectors/devices", { deviceOrigin: "/me/devices", connectorDeviceId })
			}
			initialConnectorDeviceId={(location.state as { connectorDeviceId?: string } | null)?.connectorDeviceId}
			connectorQuestion={location.state?.connectorQuestion}
			initialConnectorId={(location.state as { connectorId?: string } | null)?.connectorId}
			page={(section === "models" && page === "suppliers" ? (leaf ?? page) : page) ?? null}
			onOpenPage={(next) => {
				if (!next)
					return props.onBack(
						section === "connectors" && page === "devices" && location.state?.deviceOrigin === "/me/devices"
							? "/me/devices"
							: `/me/${section}`,
					);
				if (section === "connectors" && next === "devices") return openConnectorPage("/me/connectors/devices");
				if (section === "models") {
					if (next === "suppliers" && page && page !== "suppliers") return props.onBack("/me/models/suppliers");
					if (next === "suppliers" && leaf) return props.onBack("/me/models/suppliers");
					if (next === "add" || next.startsWith("add-") || next.startsWith("edit-") || next.startsWith("duplicate-")) {
						return props.onOpen(`/me/models/suppliers/${encodeURIComponent(next)}`);
					}
				}
				return props.onOpen(`/me/${section}/${encodeURIComponent(next)}`);
			}}
			onOpenDevices={() => props.onOpen("/me/devices", { deviceOrigin: path })}
			onTryConnector={(draft) => ask(draft, true)}
			onAddDevice={connectDevice.onAddDevice}
			onSignedOut={() => navigate("/sign-in", { replace: true })}
			onOpenLegal={(document) => navigate(`/${document}`, { state: { backgroundLocation: location } })}
		/>
	);
}

function BotModelDirectory({ onOpen }: { onOpen: (id: string) => void }) {
	const { t } = useTranslation();
	const providers = useProviders();
	const choices = modelChoices(providers.data, t("models.smart"));
	return (
		<SettingsPage title={t("models.botModels")}>
			<BotList
				onOpen={onOpen}
				modelSummary={(bot) => findModelChoice(choices, bot.modelChoice)?.name ?? t("models.botModelFollowScene")}
			/>
		</SettingsPage>
	);
}

function ConversationSettings({ bot }: { bot: { id: string; displayName: string } }) {
	const { t } = useTranslation();
	const chats = useConversations();
	const chat = botConversation(
		bot.id,
		chats.data?.items.filter((item) => !item.closedReason),
	);
	return (
		<SettingsPage title={bot.displayName}>
			{chat ? (
				<BotConversationActions key={chat.id} conversationId={chat.id} />
			) : (
				<p role="status">{t(chats.isLoading ? "app.loading" : "errors.not_found")}</p>
			)}
		</SettingsPage>
	);
}

function BotSettingsPage({
	botId,
	leaf,
	modelBase,
	modelPage,
	localModels,
	onOpen,
	onBack,
	onBotDirtyChange,
	onBotDeleted,
}: Pick<SettingsRouteProps, "onOpen" | "onBack" | "onBotDirtyChange" | "onBotDeleted"> & {
	botId: string;
	leaf: string | undefined;
	modelBase?: string;
	modelPage?: BotModelSubpage | undefined;
	localModels?: readonly ModelChoice[];
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const defaultBot = useBot();
	const contacts = useContacts();
	const candidate = defaultBot?.id === botId ? defaultBot : contacts.data?.items.find((item) => item.id === botId);
	const bot =
		person && candidate?.kind === "bot" && (candidate === defaultBot || candidate.ownerId === person.id)
			? candidate
			: null;
	if (!bot && contacts.isLoading) {
		return (
			<SettingsPage title={t("bots.myBots")}>
				<p role="status" className="text-caption text-[var(--color-text-secondary)]">
					{t("app.loading")}
				</p>
			</SettingsPage>
		);
	}
	if (!bot && contacts.isError && !contacts.data) {
		return (
			<SettingsPage title={t("bots.myBots")}>
				<div className="flex items-center gap-[var(--spacing-3)]">
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("bots.loadFailed")}
					</p>
					<Button variant="link" size="sm" onClick={() => void contacts.refetch()}>
						{t("app.retry")}
					</Button>
				</div>
			</SettingsPage>
		);
	}
	if (!bot) return <NotFoundPage />;

	const path = botSettingsPath(botId);
	const backToBot = () => onBack(path);
	if (leaf === "conversation") return <ConversationSettings bot={bot} />;
	if (leaf === "profile") {
		return (
			<SettingsPage title={t("bots.basicProfile")} description={`@${bot.handle}`}>
				<BotForm key={botId} mode="edit" settings bot={bot} onSaved={backToBot} onDirtyChange={onBotDirtyChange} />
			</SettingsPage>
		);
	}
	if (leaf === "soul") {
		return (
			<SettingsPage title={t("botStatus.soul")}>
				<BotSoulEditor key={botId} botId={botId} onSaved={backToBot} onDirtyChange={onBotDirtyChange} />
			</SettingsPage>
		);
	}
	if (leaf === "model") {
		const base = modelBase ?? `${path}/model`;
		const title =
			modelPage === "allowed"
				? t("models.botModelAllowed")
				: modelPage === "subtask"
					? t("models.subtaskTitle")
					: modelPage === "default"
						? t(bot.subtaskModelOrder !== undefined ? "models.primaryTitle" : "models.botModelDefault")
						: bot.displayName;
		return (
			<SettingsPage title={title}>
				<BotModelPage
					bot={bot}
					page={modelPage}
					localModels={localModels}
					onOpenPage={(next) => onOpen(`${base}/${next}`)}
				/>
			</SettingsPage>
		);
	}
	if (leaf) return <NotFoundPage />;
	return (
		<SettingsPage title={bot.displayName}>
			<BotOverviewWithValues
				bot={bot}
				showHandle
				onEdit={() => onOpen(`${path}/profile`)}
				onSoul={() => onOpen(`${path}/soul`)}
				onModel={() => onOpen(`${path}/model`)}
				onChannels={() => onOpen(channelsSettingsPath(botId), { channelOriginBotId: botId })}
				onDeleted={(conversationId) => {
					onBack("/me/bots");
					onBotDeleted(conversationId);
				}}
			/>
		</SettingsPage>
	);
}

import { PasswordSetupForm } from "../features/auth/index.ts";
