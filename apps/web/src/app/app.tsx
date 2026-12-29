import {
	createDefaultStorage,
	DataProvider,
	useData,
	useDeviceRegistration,
	useLocalePreference,
	useMe,
	useRealtimeSync,
	useSessionStore,
} from "@yonder/ui-data";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { AndroidResourcesRuntime, androidResourcesSupported } from "../lib/android-resources-runtime.tsx";
import { mobileBackgroundTasks } from "../lib/background-tasks.ts";
import { apiBaseUrl, BUILD_VERSION } from "../lib/config.ts";
import { createContactStorage } from "../lib/contact-preferences.ts";
import {
	closeContactWindow,
	isContactWindow,
	requestMainAccessToken,
	serveContactWindowSession,
} from "../lib/contact-window.ts";
import { CustomConnectorsRuntime, customConnectorsSupported } from "../lib/custom-connectors-runtime.tsx";
import { stopDesktopBotMcp } from "../lib/desktop-bot-mcp.ts";
import { DeviceDiagnosticsRuntime } from "../lib/device-diagnostics-runtime.tsx";
import { useDeviceFileCacheMaintenance } from "../lib/device-file-cache.ts";
import { loadStableInstallationId, loadSystemDeviceName, SystemDeviceName, useDeviceInfo } from "../lib/device-info.ts";
import { DeviceModelRuntime } from "../lib/device-model-runtime.tsx";
import { DeviceModelWireRuntime } from "../lib/device-model-wire-runtime.tsx";
import { DeviceSetupRuntime } from "../lib/device-setup-runtime.tsx";
import { HostBridgeRuntime, stopHostBridge } from "../lib/host-bridge-runtime.tsx";
import {
	clearShareDestination,
	donateShareRecipient,
	syncShareDestination,
	useIosShareRecovery,
} from "../lib/ios-share.ts";
import { createKeychainStorage, isTauri, type KeychainStorage } from "../lib/keychain.ts";
import { LanDirectRuntime, stopLanDirect } from "../lib/lan-direct-runtime.tsx";
import { appleResourcesSupported, localFilesSupported, resetLocalFiles } from "../lib/local-files.ts";
import { LocalFilesRuntime } from "../lib/local-files-runtime.tsx";
import { resetMeetingRecorder } from "../lib/meeting-recorder.ts";
import { isNativeMobileNotifications } from "../lib/native-notifications.ts";
import { currentPlatform, isIosHomeScreenWebApp } from "../lib/platform.ts";
import { ProviderRelayRuntime, providerRelaySupported } from "../lib/provider-relay-runtime.tsx";
import { PhotoRotations, photoRotations } from "../preview/photo-rotation.tsx";
import { BetaWebAccess } from "../updates/beta-web-access.tsx";
import { browserBeta } from "../updates/channel-path.ts";
import { UpdateOfferProvider, UpdateProvider } from "../updates/provider.tsx";
import { ConnectorContinuationNotices } from "./connector-continuation-notices.tsx";
import { DesktopUiSizeShortcuts } from "./desktop-ui-size-shortcuts.tsx";
import { prepareOutgoingFile } from "./draft-file.ts";
import { NativePushRegistration } from "./native-push-registration.tsx";
import { AppRouter } from "./router.tsx";
import { WebPushRegistration } from "./web-push-registration.tsx";
import { WindowsWindowControls } from "./windows-window-controls.tsx";

/**
 * Assembly only: providers, then the router. This file may import every layer; nothing else in the
 * app does more than pick a page.
 */
const DeviceWebRuntime = lazy(async () => ({
	default: (await import("../lib/device-web/runtime.tsx")).DeviceWebRuntime,
}));
const preview =
	import.meta.env.VITE_YONDER_PREVIEW === "1"
		? {
				async request(action: string, body: unknown) {
					const { invoke } = await import("@tauri-apps/api/core");
					return invoke<{ status: number; body: unknown }>("preview_account", { action, body });
				},
			}
		: undefined;

export function App() {
	const contactStorage = useMemo(() => (isContactWindow() ? createContactStorage() : undefined), []);
	const needsShellBoot = isTauri() && !contactStorage;
	const shellStorage = useMemo(() => (needsShellBoot ? createDefaultStorage() : undefined), [needsShellBoot]);
	// Read the native device name and stable installation ID alongside the keychain so sign-in,
	// session restoration, and device registration agree.
	const [shell, setShell] = useState<{ keychain: KeychainStorage; name: string | null } | null>(null);

	useEffect(() => {
		if (!needsShellBoot || !shellStorage) return;
		let cancelled = false;
		// Cleanup of any stale MCP bridge runs in the background so it never blocks first paint.
		void stopDesktopBotMcp().catch(() => {});
		void Promise.all([createKeychainStorage(), loadSystemDeviceName(), loadStableInstallationId(shellStorage)]).then(
			async ([keychain, name]) => {
				await keychain.ready;
				if (!cancelled) setShell({ keychain, name });
			},
		);
		return () => {
			cancelled = true;
		};
	}, [needsShellBoot, shellStorage]);

	if (needsShellBoot && !shell) return <BootSplash />;

	const resolvedApiBase = apiBaseUrl({ shell: isTauri(), dev: import.meta.env.DEV });
	return (
		<DataProvider
			backgroundTasks={isTauri() && currentPlatform() !== "desktop" ? mobileBackgroundTasks : undefined}
			preview={preview}
			baseUrl={resolvedApiBase}
			{...(isTauri() && currentPlatform() === "ios" ? { onSessionReady: syncShareDestination } : {})}
			appVersion={BUILD_VERSION}
			clientKind={isTauri() ? "shell" : "web"}
			// iOS copies the browser's cookies into a new Home Screen app. Sign in there to get its own session.
			restoreUnmarkedWebSession={!isIosHomeScreenWebApp()}
			{...(shell ? { refreshTokenStorage: shell.keychain } : {})}
			{...(isContactWindow() ? { refreshAccessToken: requestMainAccessToken } : {})}
			{...(contactStorage
				? { storage: contactStorage }
				: { ...(shellStorage ? { storage: shellStorage } : {}), onSessionChange: changeSession })}
		>
			<SystemDeviceName value={shell?.name ?? null}>
				<Localised />
			</SystemDeviceName>
		</DataProvider>
	);
}

/**
 * The language provider sits inside the data provider because the stored choice lives in the same
 * storage the data layer owns. Switching language rebuilds the i18next instance in place.
 */
function Localised() {
	const { client, storage } = useData();
	const signedIn = useSessionStore((state) => state.status === "signed-in");
	const personId = useMe({ enabled: signedIn }).data?.member.id;
	const rotations = useMemo(
		() => photoRotations(storage, signedIn ? personId : undefined),
		[storage, signedIn, personId],
	);
	const device = useDeviceInfo(storage, BUILD_VERSION);
	const registration = useDeviceRegistration(isContactWindow() ? null : device);
	const { locale } = useLocalePreference();
	const i18n = useMemo(() => createI18n(locale as Locale), [locale]);
	const ios = isTauri() && currentPlatform() === "ios";
	useIosShareRecovery(ios);
	useRealtimeSync(prepareOutgoingFile, ios ? donateShareRecipient : undefined);
	useDeviceFileCacheMaintenance(signedIn && !isContactWindow() ? personId : undefined);
	useEffect(() => {
		let stop: (() => void) | undefined;
		let cancelled = false;
		void serveContactWindowSession(client).then((unlisten) => {
			if (cancelled) unlisten();
			else stop = unlisten;
		});
		return () => {
			cancelled = true;
			stop?.();
		};
	}, [client]);

	const [backgroundReady, setBackgroundReady] = useState(false);

	useEffect(() => {
		if (!registration.isSuccess || !signedIn) {
			setBackgroundReady(false);
			return;
		}
		// Defer non-critical update & diagnostics checks so they never compete with initial boot or Onboarding on slow links.
		const timer = window.setTimeout(() => {
			if (!window.location.pathname.startsWith("/setup/")) {
				setBackgroundReady(true);
			}
		}, 3000);
		return () => window.clearTimeout(timer);
	}, [registration.isSuccess, signedIn]);

	useEffect(() => {
		document.documentElement.lang = locale;
	}, [locale]);

	return (
		<I18nextProvider i18n={i18n}>
			<DesktopUiSizeShortcuts />
			<WindowsWindowControls />
			<AppNoticeProvider scope={signedIn ? personId : undefined}>
				{signedIn && personId && !isContactWindow() ? <ConnectorContinuationNotices key={personId} /> : null}
				{registration.isSuccess && isNativeMobileNotifications() ? <NativePushRegistration /> : null}
				{registration.isSuccess && signedIn && !isNativeMobileNotifications() ? <WebPushRegistration /> : null}
				{localFilesSupported() ? <DeviceModelRuntime /> : null}
				{localFilesSupported() ? <DeviceModelWireRuntime /> : null}
				{localFilesSupported() ? <DeviceSetupRuntime /> : null}
				{androidResourcesSupported() ? <AndroidResourcesRuntime /> : null}
				{localFilesSupported() || appleResourcesSupported() ? (
					<LocalFilesRuntime files={localFilesSupported()} apple={appleResourcesSupported()} />
				) : null}
				{providerRelaySupported() ? <ProviderRelayRuntime /> : null}
				{customConnectorsSupported() ? <CustomConnectorsRuntime /> : null}
				{signedIn && !isContactWindow() ? <HostBridgeRuntime /> : null}
				{signedIn && isTauri() && !isContactWindow() ? <LanDirectRuntime /> : null}
				{signedIn && isTauri() && !isContactWindow() ? (
					<Suspense fallback={null}>
						<DeviceWebRuntime />
					</Suspense>
				) : null}
				<UpdateOfferProvider
					owner={signedIn && !isContactWindow() ? personId : undefined}
					offersEnabled={backgroundReady}
					devicePlatform={device.platform}
					activePreview={!isTauri() && browserBeta(window.location.pathname)}
				>
					<UpdateProvider owner={signedIn ? personId : undefined}>
						{signedIn && personId && backgroundReady ? (
							<DeviceDiagnosticsRuntime
								key={personId}
								personId={personId}
								platform={device.platform}
								appVersion={device.appVersion}
							/>
						) : null}
						<BetaWebAccess owner={signedIn ? personId : undefined}>
							<PhotoRotations.Provider value={rotations}>
								<AppRouter />
							</PhotoRotations.Provider>
						</BetaWebAccess>
					</UpdateProvider>
				</UpdateOfferProvider>
			</AppNoticeProvider>
		</I18nextProvider>
	);
}

async function changeSession() {
	await Promise.all([
		isTauri() && currentPlatform() === "ios" && clearShareDestination(),
		closeContactWindow(),
		resetLocalFiles(),
		resetMeetingRecorder(),
		stopDesktopBotMcp().catch(() => {}),
		stopHostBridge().catch(() => {}),
		stopLanDirect().catch(() => {}),
	]);
}

function BootSplash() {
	return (
		<div className="flex min-h-dvh items-center justify-center bg-[var(--color-bg-base)]">
			<span
				role="status"
				aria-label="loading"
				className="size-6 animate-spin rounded-full border-2 border-[var(--color-border-default)] border-t-[var(--color-accent)]"
			/>
		</div>
	);
}
