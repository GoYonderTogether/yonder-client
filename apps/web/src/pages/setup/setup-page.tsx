import { Avatar, Button, IconButton, TextField } from "@yonder/ui-components";
import {
	keys,
	useApi,
	useBot,
	useData,
	useDataQueryClient,
	usePerson,
	useUpdateBot,
	useUploadBotAvatar,
} from "@yonder/ui-data";
import { ShellProvider, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronLeft, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { AuthLayout } from "../../features/auth/index.ts";
import { ConnectorSetup, useSetupConnectors } from "../../features/me/index.ts";
import { BOT_NAME_MAX, BotAvatarSheet } from "../../features/members/index.ts";
import { appleResourcesSupported, useLocalFilesSetup } from "../../lib/local-files.ts";
import { currentPlatform, isDesktopExperience } from "../../lib/platform.ts";
import { Splash } from "../splash.tsx";
import { deviceWelcomeKey } from "./device-welcome-key.ts";
import {
	isSetupStep,
	nextStep,
	previousStep,
	SETUP_STEPS,
	type SetupStep,
	setupPath,
	stepsFor,
} from "./setup-steps.ts";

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
		unavailable: setup.unavailable || (pending && timedOut),
	};
}

/**
 * `/setup/:step`. Minimal two-layer onboarding:
 * 1. Account-level (`bot`): title, clickable centered Bot avatar (opens BotAvatarSheet), name field, skip/next.
 * 2. Device-level (`connect`): optional highest-value connectors for this device.
 */
export function SetupPage() {
	const { step } = useParams();
	const { t } = useTranslation();
	const navigate = useNavigate();
	const api = useApi();
	const { storage } = useData();
	const key = deviceWelcomeKey(usePerson()?.id, storage.get("installation-id"));
	const client = useDataQueryClient();
	const [completion, setCompletion] = useState<"idle" | "pending" | "error">("idle");
	const [skippedSteps, setSkippedSteps] = useState<SetupStep[]>([]);
	const connectable = useDeviceSetup();
	const { localFiles } = connectable;
	// Do not finish account setup while the native adapter or connector catalog is still starting.
	const canConnect =
		(step === "connect" || !connectable.skipWelcome) &&
		(connectable.definitions.length > 0 || appleResourcesSupported());
	if (!isSetupStep(step)) return <Navigate to={setupPath(SETUP_STEPS[0])} replace />;
	if (step === "connect" && !connectable.loading && !canConnect) return <Navigate to={setupPath("bot")} replace />;

	const go = (target: SetupStep) => navigate(setupPath(target), { replace: true });
	const finish = async (skipped = skippedSteps) => {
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
	const forward = (skipped: boolean) => {
		const nextSkipped = skippedSteps.filter((item) => item !== step);
		if (skipped) nextSkipped.push(step);
		setSkippedSteps(nextSkipped);
		const next = nextStep(step, canConnect);
		if (next) go(next);
		else void finish(nextSkipped);
	};
	const back = previousStep(step, canConnect);
	const steps = stepsFor(canConnect);
	const retry =
		completion === "error" ? (
			<div role="alert" className="flex items-center justify-between gap-[var(--spacing-3)]">
				<p className="text-caption text-[var(--color-danger)]">{t("setup.finishFailed")}</p>
				<Button type="button" variant="secondary" size="sm" onClick={() => void finish()}>
					{t("app.retry")}
				</Button>
			</div>
		) : null;

	return (
		<AuthLayout
			panel={step !== "connect"}
			footer={
				step === "connect" ? (
					<>
						{retry}
						<ConnectActions
							disabled={completion === "pending"}
							onDone={forward}
							hasConnections={connectable.instances.length > 0}
						/>
					</>
				) : null
			}
			back={
				back ? (
					<IconButton size="sm" aria-label={t("app.back")} onClick={() => go(back)} disabled={completion === "pending"}>
						<ChevronLeft size={ICON_SIZE.md} aria-hidden="true" />
					</IconButton>
				) : null
			}
		>
			<div className="auth-stack">
				<fieldset disabled={completion === "pending"} className="flex min-w-0 flex-col gap-[var(--spacing-6)]">
					{step === "bot" ? (
						<BotStep
							checking={connectable.pending && appleResourcesSupported()}
							onDone={forward}
							isLastStep={steps.length === 1}
							finishing={completion === "pending"}
						/>
					) : null}
					{step === "connect" ? <ConnectStep localFiles={localFiles} /> : null}
					{step === "bot" ? retry : null}
				</fieldset>
			</div>
		</AuthLayout>
	);
}

/** Minimal Bot setup: title + clickable centered avatar + name field + skip/next. */
function BotStep({
	checking,
	onDone,
	isLastStep,
	finishing,
}: {
	onDone: (skipped: boolean) => void;
	checking: boolean;
	isLastStep: boolean;
	finishing: boolean;
}) {
	const { t } = useTranslation();
	const bot = useBot();
	const updateBot = useUpdateBot();
	const uploadAvatar = useUploadBotAvatar();

	const [name, setName] = useState(bot?.displayName ?? "Yonder");
	const [editedName, setEditedName] = useState(false);
	const [color, setColor] = useState(bot?.avatarColor ?? "");
	const [pendingFile, setPendingFile] = useState<File | null>(null);
	const [previewUrl, setPreviewUrl] = useState<string | null>(bot?.avatarUrl ?? null);
	const [sheetOpen, setSheetOpen] = useState(false);

	useEffect(() => {
		if (!bot || editedName) return;
		setName(bot.displayName);
		setColor(bot.avatarColor ?? "");
		setPreviewUrl(bot.avatarUrl ?? null);
	}, [bot, editedName]);

	useEffect(() => {
		if (!pendingFile) return;
		const url = URL.createObjectURL(pendingFile);
		setPreviewUrl(url);
		return () => URL.revokeObjectURL(url);
	}, [pendingFile]);

	const trimmedName = name.trim() || "Yonder";

	const handleSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		if (checking) return;
		if (bot) {
			const nextColor = pendingFile || previewUrl ? "" : color;
			const nameChanged = trimmedName !== bot.displayName;
			const colorChanged = nextColor !== (bot.avatarColor ?? "");
			const avatarCleared = !pendingFile && !previewUrl && !!bot.avatarUrl;
			if (avatarCleared) void updateBot.mutateAsync({ id: bot.id, clearAvatar: true }).catch(() => {});
			if (nameChanged || colorChanged) {
				void updateBot
					.mutateAsync({
						id: bot.id,
						...(nameChanged ? { displayName: trimmedName } : {}),
						...(colorChanged ? { avatarColor: nextColor } : {}),
					})
					.catch(() => {});
			}
			if (pendingFile) void uploadAvatar.mutateAsync({ id: bot.id, file: pendingFile }).catch(() => {});
		}
		onDone(false);
	};

	return (
		<>
			<form className="flex flex-col items-center gap-[var(--spacing-6)] pt-[var(--spacing-2)]" onSubmit={handleSubmit}>
				<h1 className="text-h1 text-center text-[var(--color-text-primary)]">{t("setup.botTitle")}</h1>

				<button
					type="button"
					aria-label={t("setup.botAvatarEdit")}
					aria-haspopup="dialog"
					aria-expanded={sheetOpen}
					onClick={() => setSheetOpen(true)}
					className="group relative rounded-[var(--radius-panel)] transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-accent)]"
				>
					<Avatar
						name={trimmedName}
						src={previewUrl}
						color={previewUrl ? undefined : color || undefined}
						kind="bot"
						size={80}
					/>
					<span
						aria-hidden="true"
						className="absolute -right-1.5 -bottom-1.5 grid size-7 place-items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] shadow-sm transition-opacity group-hover:text-[var(--color-text-primary)]"
					>
						<Pencil size={12} />
					</span>
				</button>

				<div className="w-full">
					<TextField
						id="setup-bot-name"
						label=""
						aria-label={t("setup.botNameLabel")}
						fieldSize="lg"
						className="text-center"
						value={name}
						onChange={(event) => {
							setEditedName(true);
							setName(event.target.value);
						}}
						placeholder="Yonder"
						maxLength={BOT_NAME_MAX}
					/>
				</div>

				<div className="flex w-full gap-[var(--spacing-2)] pt-[var(--spacing-2)]">
					<Button
						type="button"
						variant="ghost"
						size="lg"
						className="shrink-0 whitespace-nowrap"
						disabled={checking}
						onClick={() => onDone(true)}
					>
						{t("setup.connectSkip")}
					</Button>
					<Button
						type="submit"
						disabled={checking}
						variant="primary"
						size="lg"
						className="flex-1 whitespace-nowrap"
						loading={finishing}
					>
						{isLastStep ? t("setup.start") : t("setup.next")}
					</Button>
				</div>
			</form>

			<BotAvatarSheet
				open={sheetOpen}
				onClose={() => setSheetOpen(false)}
				name={trimmedName}
				value={{ color, avatarUrl: previewUrl }}
				onSelectColor={(nextColor) => {
					setPendingFile(null);
					setPreviewUrl(null);
					setColor(nextColor);
				}}
				onSelectFile={(file) => {
					setColor("");
					setPendingFile(file);
				}}
				disabled={finishing}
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
		<AuthLayout panel={false} footer={<ConnectActions onDone={onDone} hasConnections={instances.length > 0} />}>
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
	disabled,
}: {
	onDone: (skipped: boolean) => void;
	hasConnections: boolean;
	disabled?: boolean;
}) {
	const { t } = useTranslation();
	return (
		<div className="flex flex-col items-center gap-[var(--spacing-2)] text-center">
			<Button
				variant="primary"
				size="lg"
				pill
				block
				className="max-w-[240px] bg-[var(--color-text-primary)]! text-[var(--color-bg-base)]! enabled:hover:opacity-90"
				disabled={disabled}
				onClick={() => onDone(!hasConnections)}
			>
				{t("setup.connectDone")}
			</Button>
			<p className="text-caption text-balance text-[var(--color-text-secondary)]">{t("setup.connectPrivacy")}</p>
		</div>
	);
}
