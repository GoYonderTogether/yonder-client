import { Avatar, Button, TextInput } from "@yonder/ui-components";
import { keys, useApi, useBot, useData, useDataQueryClient, usePerson } from "@yonder/ui-data";
import { ShellProvider, useShellChrome } from "@yonder/ui-shell";
import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { AuthLayout } from "../../features/auth/index.ts";
import { ConnectorSetup, useSetupConnectors } from "../../features/me/index.ts";
import { BOT_NAME_MAX, BotAvatarSheet, useBotAvatarDraft } from "../../features/members/index.ts";
import { appleResourcesSupported, useLocalFilesSetup } from "../../lib/local-files.ts";
import { currentPlatform, isDesktopExperience } from "../../lib/platform.ts";
import { BotMotion } from "../bot-motion.tsx";
import { Splash } from "../splash.tsx";
import { deviceWelcomeKey } from "./device-welcome-key.ts";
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

const actionClass =
	"max-w-[240px] bg-[var(--color-text-primary)]! text-[var(--color-bg-base)]! enabled:hover:opacity-90";

export function SetupPage() {
	const { step } = useParams();
	const navigate = useNavigate();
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
		return <Navigate to={setupPath("bot")} replace />;

	const finish = async (skipped: SetupStep[] = []) => {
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
				footer={
					<ConnectActions
						disabled={completion === "pending"}
						failed={completion === "error"}
						onDone={(skip) => void finish(skip ? ["connect"] : [])}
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

	const next = nextStep(step, canConnect);
	return (
		<AuthLayout panel={false}>
			<BotStep
				checking={pending}
				onDone={() => (next ? navigate(setupPath(next), { replace: true }) : void finish())}
				isLastStep={!next}
				finishing={completion === "pending"}
				retry={completion === "error" ? () => void finish() : undefined}
			/>
		</AuthLayout>
	);
}

function BotStep({
	checking,
	onDone,
	isLastStep,
	finishing,
	retry,
}: {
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
	const storedName = bot?.displayName || "Yonder";
	const trimmed = (name ?? storedName).trim();
	const busy = saving || finishing;
	const editing = name !== null;
	const disabled = busy || !!retry;

	const handleSubmit = async (event: React.FormEvent) => {
		event.preventDefault();
		if (busy) return;
		if (retry) return retry();
		if (checking) return;
		if (!trimmed) return setError(t("bots.nameRequired"));
		const renamed = trimmed !== storedName;
		if (renamed || draft.changed) {
			if (!bot) return setError(t("bots.saveFailed"));
			setSaving(true);
			setError(null);
			try {
				await draft.save(renamed ? { displayName: trimmed } : {});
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
			<form className="flex flex-col items-center gap-[var(--spacing-6)] text-center" onSubmit={handleSubmit}>
				<button
					type="button"
					aria-label={t("setup.botAvatarEdit")}
					aria-haspopup="dialog"
					aria-expanded={sheetOpen}
					disabled={disabled}
					onClick={() => setSheetOpen(true)}
					className="group relative size-24 rounded-full motion-safe:transition-transform motion-safe:enabled:hover:scale-[1.03]"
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
					<span
						aria-hidden="true"
						className="absolute bottom-0 right-0 grid size-7 place-items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] shadow-sm group-hover:text-[var(--color-text-primary)]"
					>
						<Pencil size={12} />
					</span>
				</button>

				<div className="flex w-full flex-col items-center gap-[var(--spacing-2)]">
					{editing ? (
						<div className="w-full max-w-xs">
							<TextInput
								autoFocus
								onFocus={(event) => event.currentTarget.select()}
								aria-label={t("setup.botNameLabel")}
								fieldSize="lg"
								className="[&_input]:text-center"
								value={name}
								disabled={disabled}
								onChange={(event) => {
									setName(event.target.value);
									setError(null);
								}}
								placeholder={storedName}
								maxLength={BOT_NAME_MAX}
							/>
						</div>
					) : (
						<h1 className="max-w-full text-h1 text-[var(--color-text-primary)]">
							<button
								type="button"
								className="max-w-full [overflow-wrap:anywhere] hover:underline underline-offset-4"
								disabled={disabled}
								onClick={() => setName(storedName)}
								title={t("setup.rename")}
							>
								{t("setup.botTitle", { name: storedName })}
								<Pencil
									aria-hidden="true"
									size={15}
									className="inline-block align-middle text-[var(--color-text-secondary)]"
								/>
							</button>
						</h1>
					)}
					<p className="text-body text-balance text-[var(--color-text-secondary)]">{t("setup.greeting")}</p>
				</div>

				<div className="flex w-full flex-col items-center gap-[var(--spacing-2)] pt-[var(--spacing-2)]">
					{retry || error ? (
						<p role="alert" className="text-caption text-[var(--color-danger)]">
							{retry ? t("setup.finishFailed") : error}
						</p>
					) : null}
					<Button
						type="submit"
						variant="primary"
						size="lg"
						pill
						block
						className={actionClass}
						loading={busy || (checking && !retry)}
					>
						{retry ? t("app.retry") : isLastStep ? t("setup.start") : t("setup.connectDone")}
					</Button>
					{!retry && (editing || draft.changed) ? (
						<Button
							type="button"
							variant="ghost"
							disabled={busy}
							onClick={() => {
								setName(null);
								draft.reset();
								setError(null);
							}}
						>
							{t("setup.discard")}
						</Button>
					) : null}
				</div>
			</form>

			<BotAvatarSheet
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
