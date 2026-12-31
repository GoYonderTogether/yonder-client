import { Avatar, Button } from "@yonder/ui-components";
import { keys, useApi, useBot, useData, useDataQueryClient, usePerson } from "@yonder/ui-data";
import { ShellProvider, useShellChrome } from "@yonder/ui-shell";
import { ChevronLeft, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useParams } from "react-router";
import { AuthLayout } from "../../features/auth/index.ts";
import { ConnectorSetup, useSetupConnectors } from "../../features/me/index.ts";
import { BOT_NAME_MAX, BotAvatarSheet, useBotAvatarDraft } from "../../features/members/index.ts";
import { appleResourcesSupported, useLocalFilesSetup } from "../../lib/local-files.ts";
import { currentPlatform, isDesktopExperience } from "../../lib/platform.ts";
import { BotMotion } from "../bot-motion.tsx";
import { Splash } from "../splash.tsx";
import { deviceWelcomeKey } from "./device-welcome-key.ts";
import { PersonalSetup } from "./personal-setup.tsx";
import { SetupFrame } from "./setup-frame.tsx";
import { isSetupStep, nextStep, SETUP_STEPS, type SetupStep, setupPath } from "./setup-steps.ts";

function useDeviceSetup() {
	const { localFiles, loading } = useLocalFilesSetup();
	const setup = useSetupConnectors(localFiles);
	// Optional setup must never hold the home screen indefinitely on a stalled bridge or network.
	const [timedOut, setTimedOut] = useState(false);
	const pending = loading || setup.loading;
	useEffect(() => {
		if (!pending) return;
		const timer = setTimeout(() => setTimedOut(true), 3000);
		return () => clearTimeout(timer);
	}, [pending]);
	return {
		...setup,
		localFiles,
		pending: pending && !timedOut,
		stalled: pending && timedOut,
		unavailable: setup.unavailable || (pending && timedOut),
	};
}

const actionClass = "max-w-xs bg-[var(--color-text-primary)]! text-[var(--color-bg-base)]! enabled:hover:opacity-90";

export function SetupPage() {
	const { step } = useParams();
	const navigate = useNavigate();
	const { t } = useTranslation();
	// Remember the step and skip flag across reloads. Profile values never go into navigation state.
	const { state } = useLocation();
	const skippedProfile = state?.skippedProfile === true;
	const api = useApi();
	const { storage } = useData();
	const key = deviceWelcomeKey(usePerson()?.id, storage.get("installation-id"));
	const client = useDataQueryClient();
	const [completion, setCompletion] = useState<"idle" | "pending" | "error">("idle");

	const connectable = useDeviceSetup();
	const { localFiles, pending, stalled } = connectable;
	// Do not finish account setup while the native adapter or connector catalog is still starting.
	const canConnect =
		(step === "connect" || (!connectable.skipWelcome && !stalled)) &&
		(connectable.definitions.length > 0 || appleResourcesSupported());
	if (!isSetupStep(step)) return <Navigate to={setupPath(SETUP_STEPS[0])} replace />;
	if (step === "connect" && !pending && !canConnect && completion === "idle")
		return <Navigate to={setupPath("bot")} replace state={{ skippedProfile }} />;

	const go = (target: SetupStep, skipped = skippedProfile) => {
		setCompletion("idle");
		navigate(setupPath(target), {
			replace: true,
			state: { skippedProfile: skipped, returnToAvatar: target === "you" },
		});
	};
	const back = (target: SetupStep, disabled: boolean) => (
		<Button variant="ghost" size="sm" disabled={disabled} onClick={() => go(target)}>
			<ChevronLeft size={16} aria-hidden="true" />
			{t("app.back")}
		</Button>
	);
	const finish = async (skipConnections = false) => {
		const skipped: SetupStep[] = skippedProfile ? ["you"] : [];
		if (skipConnections) skipped.push("connect");
		setCompletion("pending");
		try {
			const { conversationId } = await api.completeOnboarding(skipped);
			if (step === "connect" && key) storage.set(key, "1");
			void Promise.all([
				client.invalidateQueries({ queryKey: keys.conversations.all() }),
				client.invalidateQueries({ queryKey: keys.messages.latest(conversationId) }),
			]);
			navigate(`/messages/${encodeURIComponent(conversationId)}`, { replace: true });
		} catch {
			setCompletion("error");
		}
	};
	if (step === "connect") {
		return (
			<AuthLayout
				panel={false}
				back={back("bot", completion === "pending")}
				footer={
					<ConnectActions
						disabled={completion === "pending"}
						failed={completion === "error"}
						onDone={(skip) => void finish(skip)}
						hasConnections={connectable.instances.length > 0}
					/>
				}
			>
				<fieldset disabled={completion === "pending"} className="min-w-0">
					<ConnectStep localFiles={localFiles} />
				</fieldset>
			</AuthLayout>
		);
	}

	const next = nextStep("bot", canConnect);
	return (
		<AccountSetup
			personal={step === "you"}
			onPersonalDone={(skipped) => go("bot", skipped)}
			back={() => go("you")}
			returnToAvatar={state?.returnToAvatar === true}
			skippedProfile={skippedProfile}
			checking={pending}
			onDone={() => (next ? go(next) : void finish())}
			isLastStep={!next}
			finishing={completion === "pending"}
			retry={completion === "error" ? () => void finish() : undefined}
		/>
	);
}

// Both pages share the same mount so returning to personal details preserves unsaved Bot edits.
function AccountSetup({
	personal,
	returnToAvatar,
	skippedProfile,
	onPersonalDone,
	back,
	checking,
	onDone,
	isLastStep,
	finishing,
	retry,
}: {
	personal: boolean;
	onPersonalDone: (skipped: boolean) => void;
	back: () => void;
	returnToAvatar: boolean;
	skippedProfile: boolean;
	onDone: () => void;
	checking: boolean;
	isLastStep: boolean;
	finishing: boolean;
	retry: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const bot = useBot();
	const draft = useBotAvatarDraft(bot);
	const { color, avatarUrl } = draft.value;
	const classic = !avatarUrl && !color;
	const [name, setName] = useState<string | null>(null);
	const [sheetOpen, setSheetOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const storedName = bot?.displayName || t("app.name");
	const trimmed = (name ?? storedName).trim();
	const busy = saving || finishing;
	const editing = name !== null && name !== storedName;
	const disabled = busy || !!retry;

	if (personal)
		return (
			<PersonalSetup
				initialStep={returnToAvatar ? 2 : 0}
				initialSkipped={returnToAvatar ? skippedProfile : true}
				onDone={onPersonalDone}
			/>
		);
	const handleSubmit = async () => {
		if (busy) return;
		if (retry) return retry();
		if (checking) return;
		if (!trimmed) return setError(t("bots.nameRequired"));
		if ([...trimmed].length > BOT_NAME_MAX) return setError(t("bots.nameTooLong"));
		const renamed = trimmed !== storedName;
		if (renamed || draft.changed) {
			if (!bot) return setError(t("bots.saveFailed"));
			setSaving(true);
			setError(null);
			try {
				await draft.save(renamed ? { displayName: trimmed } : {});
				setName(null);
				draft.reset();
			} catch (cause) {
				setError(cause instanceof Error ? cause.message : t("bots.saveFailed"));
				return;
			} finally {
				setSaving(false);
			}
		}
		onDone();
	};

	return (
		<>
			<SetupFrame
				step={3}
				onSubmit={handleSubmit}
				busy={busy}
				disabled={checking && !retry}
				onBack={back}
				title={t("setup.botTitle")}
				error={retry ? t("setup.finishFailed") : error}
				action={retry ? t("app.retry") : isLastStep ? t("setup.start") : t("setup.nextConnections")}
				onDiscard={
					!retry && (editing || draft.changed)
						? () => {
								setName(null);
								draft.reset();
								setError(null);
							}
						: undefined
				}
			>
				<button
					type="button"
					className="setup-portrait setup-bot"
					aria-label={t("setup.botAvatarEdit")}
					aria-haspopup="dialog"
					aria-expanded={sheetOpen}
					disabled={disabled}
					onClick={() => setSheetOpen(true)}
				>
					{classic ? (
						<BotMotion action="idle" />
					) : (
						<Avatar
							name={trimmed || storedName}
							src={avatarUrl}
							color={avatarUrl ? undefined : color || undefined}
							kind="bot"
							size={80}
							className="size-full!"
						/>
					)}
					<span className="setup-portrait-edit">
						<Pencil size={13} aria-hidden="true" />
					</span>
				</button>
				<input
					className="setup-name"
					aria-label={t("setup.botNameLabel")}
					enterKeyHint={isLastStep ? "done" : "next"}
					value={name ?? storedName}
					disabled={disabled}
					onChange={(event) => {
						setName(event.target.value);
						setError(null);
					}}
					placeholder={storedName}
				/>
			</SetupFrame>
			<BotAvatarSheet
				theme="dark"
				open={sheetOpen}
				onClose={() => setSheetOpen(false)}
				name={trimmed || storedName}
				value={draft.value}
				onSelectColor={(next) => {
					draft.onSelectColor(next);
					setError(null);
				}}
				onSelectFile={(file) => {
					draft.onSelectFile(file);
					setError(null);
				}}
				disabled={disabled}
			/>
		</>
	);
}

/** An existing account only needs the device step. No account completion or Bot changes. */
export function DeviceWelcome({ onDone, onSkip }: { onDone: () => void; onSkip?: () => void }) {
	const { localFiles, instances, skipWelcome, pending, unavailable } = useDeviceSetup();
	// Once shown, let the user finish at their own pace even if the next tap crosses the threshold.
	const [started, setStarted] = useState(false);
	useEffect(() => {
		if (started || pending) return;
		if ((!localFiles || unavailable || skipWelcome) && onSkip) onSkip();
		else setStarted(true);
	}, [started, pending, skipWelcome, unavailable, localFiles, onSkip]);
	if (!started) return <Splash />;
	return (
		<AuthLayout
			panel={false}
			footer={<ConnectActions returning onDone={onDone} hasConnections={instances.length > 0} />}
		>
			<ConnectStep returning localFiles={localFiles} />
		</AuthLayout>
	);
}

/** Optional device-level connectors step. */
function ConnectStep({
	returning = false,
	localFiles,
}: {
	returning?: boolean;
	localFiles: ReturnType<typeof useLocalFilesSetup>["localFiles"];
}) {
	const { t } = useTranslation();
	const chrome = useShellChrome();
	const title = returning
		? currentPlatform() === "ios"
			? t("setup.connectIphoneTitle")
			: t("setup.connectMacTitle")
		: t("setup.connectTitle");
	return (
		<div className="flex min-w-0 flex-col gap-[var(--spacing-4)]">
			<h1 className="text-h2 sm:text-h1 text-center text-balance text-[var(--color-text-primary)]">{title}</h1>
			{!returning ? (
				<p className="text-body text-center text-balance text-[var(--color-text-secondary)]">
					{t("setup.connectOptional")}
				</p>
			) : null}
			<ShellProvider value={{ ...chrome, desktop: isDesktopExperience() }}>
				{!localFiles && appleResourcesSupported() ? (
					<p role="status">{t("app.loading")}</p>
				) : (
					<ConnectorSetup localFiles={localFiles} />
				)}
			</ShellProvider>
		</div>
	);
}

function ConnectActions({
	onDone,
	hasConnections,
	returning,
	disabled,
	failed,
}: {
	onDone: (skipped: boolean) => void;
	hasConnections: boolean;
	returning?: boolean;
	disabled?: boolean;
	failed?: boolean;
}) {
	const { t } = useTranslation();
	return (
		<div className="flex flex-col items-center gap-[var(--spacing-2)] text-center">
			{failed ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("setup.finishFailed")}
				</p>
			) : null}
			<Button
				variant="primary"
				size="lg"
				pill
				block
				className={actionClass}
				disabled={disabled}
				onClick={() => onDone(!hasConnections)}
			>
				{failed ? t("app.retry") : returning ? t("setup.connectDone") : t("setup.start")}
			</Button>
			<p className="text-caption text-balance text-[var(--color-text-secondary)]">{t("setup.connectPrivacy")}</p>
		</div>
	);
}
