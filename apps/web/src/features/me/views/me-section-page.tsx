import type { DeviceSummary } from "@yonder/protocol";
import { Button, FormFooter } from "@yonder/ui-components";
import { type ModelChoice, useMe } from "@yonder/ui-data";
import { lazy, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AboutSection } from "../components/about-section.tsx";
import { AccountSection } from "../components/account-section.tsx";
import { ChangePhoneForm } from "../components/change-phone-form.tsx";
import type { ChatGptProviderAdapter } from "../components/chatgpt-provider-settings.ts";
import { DevicesSection } from "../components/devices-section.tsx";
import { GeneralSection } from "../components/empty-sections.tsx";
import { InviteSection } from "../components/invite-section.tsx";
import { ProfileEditor } from "../components/profile-editor.tsx";
import type { ProviderAddFailure, RegisterLocalProviderEndpoint } from "../components/provider-helpers.ts";
import { parseQuotaPage, QuotaSection, quotaPageTitle } from "../components/quota-section.tsx";
import { parseScenePage } from "../components/scenes-section.tsx";
import type { ConnectorQuestion } from "../connectors/connector-device-switches.tsx";
import { ConnectorsSection } from "../connectors/connectors-section.tsx";
import type { LocalFilesAdapter } from "../connectors/local-files-adapter.ts";
import type { MeSectionId } from "./sections.tsx";
import { SettingsFrame } from "./settings-frame.tsx";

const ModelsSection = lazy(() =>
	import("../components/models-section.tsx").then((module) => ({ default: module.ModelsSection })),
);

const SkillsSection = lazy(() =>
	import("../skills/skills-section.tsx").then((module) => ({ default: module.SkillsSection })),
);

export interface MeSectionPageProps {
	section: Exclude<MeSectionId, "bots" | "channels" | "notifications"> | null;
	/** A page inside a section, e.g. `password` inside `account`. */
	page: string | null;
	onManageApps?: (deviceId: string) => void;
	connectorQuestion?: ConnectorQuestion | undefined;
	initialConnectorId?: string | undefined;
	initialConnectorDeviceId?: string | undefined;
	onOpenPage: (page: string | null) => void;
	onOpenDevices?: () => void;
	onTryConnector?: ((draft: string) => void) | undefined;
	onAddDevice?: (platforms?: readonly DeviceSummary["platform"][]) => void;
	renderDeviceAction?: (device: DeviceSummary) => ReactNode;
	localFiles?: LocalFilesAdapter | undefined;
	onModelDirtyChange?: (dirty: boolean) => void;
	registerProviderEndpoint?: RegisterLocalProviderEndpoint | undefined;
	chatGptProvider?: ChatGptProviderAdapter | undefined;
	localModels?: readonly ModelChoice[] | undefined;
	onProviderAddFailure?: ProviderAddFailure | undefined;
	onSignedOut: () => void;
	onOpenLegal: (document: "terms" | "privacy") => void;
	appVersion: string;
	aboutUpdate?: ReactNode;
	generalExtra?: ReactNode;
	wechatLink?: ReactNode;
	checkoutEntry?: ReactNode;
	/** The change-password screen is provided by the app, which owns the auth feature. */
	renderChangePassword: (onDone: () => void) => ReactNode;
}

const heading = (text: string) => <h1 className="truncate">{text}</h1>;

function modelsTitleKey(page: string | null) {
	const scene = parseScenePage(page);
	if (scene) return `models.scene.${scene}`;
	if (page === "default") return "models.primaryTitle";
	if (page === "subtask") return "models.taskTitle";
	if (page === "policy") return "models.policy.name";
	if (page === "background") return "models.backgroundTitle";
	if (page === "suppliers") return "models.suppliers";
	if (page === "add" || page === "add-openai" || page?.startsWith("duplicate-")) return "models.add";
	return page ? "models.edit" : "me.sections.models";
}

function skillsTitleKey(page: string | null) {
	if (page === "import") return "skills.import";
	if (page?.startsWith("replace-")) return "skills.replace";
	if (page?.startsWith("view-")) return "skills.detail";
	return "skills.title";
}

/**
 * One section of 「我」, as a layer-two page: pushed on a phone, in the right-hand column on a
 * desktop. A page inside a section (change password) is the next page of the same layer.
 */
export function MeSectionPage(props: MeSectionPageProps) {
	const { section, page, onOpenPage, onAddDevice } = props;
	const { t, i18n } = useTranslation();
	const me = useMe();
	function frame(title: ReactNode, content: ReactNode) {
		return (
			<SettingsFrame title={title} section={page ? null : section}>
				{content}
			</SettingsFrame>
		);
	}

	switch (section) {
		case null:
			return frame(null, null);
		case "profile":
			return frame(t("me.editProfile"), <ProfileEditor onDirtyChange={props.onModelDirtyChange} />);

		case "account":
			if (page === "password") {
				return frame(
					heading(me.data?.hasPassword ? t("me.account.changePassword") : t("me.account.setPassword")),
					props.renderChangePassword(() => onOpenPage(null)),
				);
			} else if (page === "phone") {
				return frame(t("me.phoneChange.title"), <ChangePhoneForm onDone={() => onOpenPage(null)} />);
			} else {
				return frame(
					t("me.sections.account"),
					<AccountSection
						onChangePassword={() => onOpenPage("password")}
						onChangePhone={() => onOpenPage("phone")}
						onSignedOut={props.onSignedOut}
						wechatLink={props.wechatLink}
						{...(props.onOpenDevices ? { onOpenDevices: props.onOpenDevices } : {})}
					/>,
				);
			}

		case "quota": {
			const sub = parseQuotaPage(page);
			if (sub?.kind === "invite") return <InviteSection />;
			if (page && !sub) return frame(null, null);
			const title = heading(
				sub ? quotaPageTitle(sub, t, i18n.resolvedLanguage ?? i18n.language) : t("me.sections.quota"),
			);
			return (
				<QuotaSection
					page={page}
					onOpenPage={onOpenPage}
					checkoutEntry={props.checkoutEntry}
					frame={(body) => frame(title, body)}
				/>
			);
		}
		case "skills":
			return frame(heading(t(skillsTitleKey(page))), <SkillsSection page={page} onOpenPage={onOpenPage} />);

		case "models":
			return frame(
				t(modelsTitleKey(page)),
				<ModelsSection
					key={props.chatGptProvider?.scope}
					page={page}
					onOpenPage={onOpenPage}
					onDirtyChange={props.onModelDirtyChange}
					registerEndpoint={props.registerProviderEndpoint}
					chatGptProvider={props.chatGptProvider}
					localModels={props.localModels}
					onAddFailure={props.onProviderAddFailure}
				/>,
			);

		case "devices":
			if (page === "welcome")
				return frame(
					t("me.devices.welcome"),
					<div className="flex flex-col gap-[var(--spacing-4)]">
						<p className="text-body text-[var(--color-text-secondary)]">{t("me.devices.welcomeHint")}</p>
						<ConnectorsSection recommendedOnly localFiles={props.localFiles} />
						<FormFooter>
							<Button variant="ghost" onClick={() => onOpenPage(null)}>
								{t("me.devices.skipWelcome")}
							</Button>
							<Button variant="primary" onClick={() => onOpenPage(null)}>
								{t("me.devices.finishWelcome")}
							</Button>
						</FormFooter>
					</div>,
				);
			return frame(
				t("me.sections.devices"),
				<DevicesSection
					onAddDevice={onAddDevice ? () => onAddDevice() : undefined}
					renderDeviceAction={props.renderDeviceAction}
					onManageApps={props.onManageApps}
					onWelcome={() => onOpenPage("welcome")}
				/>,
			);

		case "connectors":
			return frame(
				t(page === "devices" ? "connectors.directory.myDevices" : "me.sections.connectors"),
				<ConnectorsSection
					devicePage={page === "devices"}
					onDevicePage={(open) => onOpenPage(open ? "devices" : null)}
					connectorQuestion={props.connectorQuestion}
					initialConnectorId={props.initialConnectorId}
					initialConnectorDeviceId={props.initialConnectorDeviceId}
					localFiles={props.localFiles}
					onOpenDevices={props.onOpenDevices}
					onAddDevice={onAddDevice}
					onTryConnector={props.onTryConnector}
				/>,
			);

		case "invite":
			return <InviteSection />;

		case "general":
			return frame(t("me.sections.general"), <GeneralSection>{props.generalExtra}</GeneralSection>);

		case "about":
			return frame(
				t("me.sections.about"),
				<AboutSection appVersion={props.appVersion} onOpenLegal={props.onOpenLegal} update={props.aboutUpdate} />,
			);
	}
}
