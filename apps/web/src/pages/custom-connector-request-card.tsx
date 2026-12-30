import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { ConnectorRequestView, CustomConnectorProposal } from "@yonder/protocol";
import { Button, ConnectorArtwork, InlineError } from "@yonder/ui-components";
import { useConnectorRequestActions, useConnectors, useDevices } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, LockKeyhole, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { useCustomConnectorReceipt } from "../features/me/connectors/custom-connector-receipt.ts";
import { DeviceText } from "../features/shared/device-reference.tsx";
import { currentCustomProposal, customConfirmation, customWakeReasons } from "../lib/custom-connector-access.ts";
import { customConnectorsSupported } from "../lib/custom-connectors-runtime.tsx";
import { hasLiveDeviceSnapshot } from "../lib/device-presence.ts";
import { focusSameHostDesktop } from "../lib/host-bridge-runtime.tsx";
import { isTauri } from "../lib/keychain.ts";
import { invokeLocalFiles, useLocalFilesContext } from "../lib/local-files.ts";
import { CustomConnectorScope, CustomScopeIntro } from "./custom-connector-scope.tsx";

interface CardProps {
	row: ConnectorRequestView;
	unavailable?: boolean | undefined;
	onRefresh?: (() => Promise<ConnectorRequestView | undefined>) | undefined;
}

export function CustomConnectorRequestCard(props: CardProps) {
	const context = useLocalFilesContext();
	const { row } = props;
	const proposal = row.proposal;
	if (!proposal) return null;
	const key = JSON.stringify([row.id, proposal.deviceId, proposal.revision, proposal.entrySha256, context?.sessionId]);
	return <GrantCard key={key} {...props} proposal={proposal} context={context} />;
}

type Phase = "idle" | "confirming" | "denying" | "reported" | "handoff" | "changed" | "error";

/** Only a failed continuation can take this path. The original grant stays untouched. */
function ResumeCustomTask({
	row,
	proposal,
	unavailable,
	onRefresh,
	resume,
}: CardProps & { proposal: CustomConnectorProposal; resume: ReturnType<typeof useConnectorRequestActions>["resume"] }) {
	const { t } = useTranslation();
	const location = useLocation();
	const retrying = useRef(false);
	const current = useConnectors({ enabled: !unavailable && !row.continuationFailure });
	const deviceId = row.deviceId ?? row.deviceHintId;
	const known =
		current.isSuccess && !current.isPaused && !current.isPlaceholderData && !current.data.snapshotUnavailable;
	const grant =
		known && !unavailable && !row.continuationFailure
			? current.data.items.find(
					(item) =>
						row.connectionIds.length === 1 &&
						item.id === row.connectionIds[0] &&
						item.connectorId === proposal.connectorId &&
						item.revision === proposal.revision &&
						item.deviceId === deviceId &&
						item.deviceId === proposal.deviceId,
				)
			: undefined;
	const receipt = useCustomConnectorReceipt(grant);
	const events = Object.values(receipt.data?.manifest.events ?? {});
	// A mixed connector may have reported a notification with no stored text.
	const stored =
		receipt.isSuccess &&
		!receipt.isPaused &&
		!receipt.isPlaceholderData &&
		receipt.data.lastEventAt &&
		events.length > 0 &&
		events.every((event) => event.recordFormat === "text");

	if (row.continuationFailure === "target_unavailable")
		return <InlineError>{t("connectors.customContinuation.unavailable")}</InlineError>;
	if (row.continuationFailure === "grant_changed" || (!unavailable && known && !grant))
		return (
			<>
				<p className="interaction-card-status">{t("connectors.customContinuation.changed")}</p>
				<Link
					className="inline-flex min-h-[var(--hit-target)] items-center font-medium text-[var(--color-accent)] underline underline-offset-4"
					to="/me/connectors"
					state={{
						tabLocation: location.pathname + location.search + location.hash,
						connectorId: proposal.connectorId,
						connectorDeviceId: proposal.deviceId,
					}}
				>
					{t("connectors.customContinuation.view")}
				</Link>
			</>
		);
	if (unavailable || (!current.isLoading && !grant) || receipt.isError || receipt.isPaused)
		return (
			<InlineError
				onRetry={() => {
					if (unavailable) void onRefresh?.();
					else if (grant) void receipt.refetch();
					else void current.refetch();
				}}
				retryLabel={t("app.retry")}
			>
				{t("connectors.loadFailed")}
			</InlineError>
		);
	if (!grant || current.isFetching || receipt.isLoading) return <p role="status">{t("app.loading")}</p>;
	return (
		<>
			<p className="interaction-card-status" role="status">
				{t(stored ? "connectors.customContinuation.stored" : "connectors.customContinuation.failed")}
			</p>
			{resume.isError && <InlineError>{t("connectors.requestContinueFailed")}</InlineError>}
			<InteractionCardActions as="div">
				<Button
					variant="primary"
					onClick={() => {
						if (retrying.current) return;
						retrying.current = true;
						resume.mutate(row.id, {
							onSettled: () => {
								retrying.current = false;
							},
						});
					}}
				>
					{t("connectors.customContinuation.retry")}
				</Button>
			</InteractionCardActions>
		</>
	);
}

function GrantCard({
	row,
	proposal,
	context,
	onRefresh,
	unavailable,
}: CardProps & { proposal: CustomConnectorProposal; context: ReturnType<typeof useLocalFilesContext> }) {
	const { t } = useTranslation();
	const { manifest, deviceId } = proposal;
	const { tools, poll } = manifest;
	const [allowed, setAllowed] = useState(() => tools.filter((tool) => tool.mode === "query").map((tool) => tool.name));
	const [wake, setWake] = useState(false);
	const [phase, setPhase] = useState<Phase>("idle");
	const pending = row.state === "pending";
	const settled = !pending && row.state !== "dispatched";
	const { cancel, handoffLocal, resume } = useConnectorRequestActions();
	const devices = useDevices({ enabled: pending && !isTauri() });
	const busy = phase === "confirming" || phase === "denying" || cancel.isPending || Boolean(handoffLocal?.isPending);
	const reported = phase === "reported" || row.state === "dispatched";
	const canDecide =
		pending && !unavailable && !!deviceId && context?.deviceId === deviceId && customConnectorsSupported();
	const canHandoff =
		pending &&
		!unavailable &&
		!isTauri() &&
		hasLiveDeviceSnapshot(devices) &&
		devices.data?.items.some(
			(item) => item.id === deviceId && item.status === "online" && item.topology?.sameHostWithCurrent === true,
		);
	const canChoose = canDecide || canHandoff;
	const hasWakeChoice = customWakeReasons(manifest, allowed).length > 0;
	const disabled = busy || reported || phase === "handoff" || phase === "changed";
	const active = useRef(false);
	useLayoutEffect(() => {
		active.current = pending;
		return () => {
			active.current = false;
		};
	}, [pending]);

	async function decide(action: "allow" | "deny" | "handoff") {
		if (!pending || busy || unavailable || reported || phase === "changed") return;
		if (action === "handoff" ? !canHandoff : !canDecide || phase === "handoff") return;
		if (action !== "deny" && !allowed.length) return;
		setPhase(action === "deny" ? "denying" : "confirming");
		const confirm = customConfirmation(row, proposal, allowed, wake);
		try {
			// The endpoint validates the target, revision, digest and selected names for each handoff.
			if (action === "handoff" && deviceId) {
				const handoff = await handoffLocal.mutateAsync({
					id: row.id,
					body: {
						deviceId,
						revision: proposal.revision,
						entrySha256: proposal.entrySha256,
						allowedTools: allowed,
						allowWake: confirm.allowWake,
					},
				});
				if (!active.current) return;
				if (handoff.bridgePort && handoff.focusNonce) void focusSameHostDesktop(handoff.bridgePort, handoff.focusNonce);
				setPhase("handoff");
				return;
			}
			if (!context) return;
			// A cached receipt is useful offline. Before either desktop decision refresh the original card.
			const latest = onRefresh ? await onRefresh() : row;
			if (!active.current) return;
			if (!latest || !currentCustomProposal(latest, row.id, context.deviceId, confirm)) {
				setPhase(latest ? "changed" : "error");
				return;
			}
			if (action === "deny") {
				await cancel.mutateAsync(row.id);
				setPhase("idle");
				return;
			}
			// Only the target shell can check the package on disk, persist its grant and report ready.
			await invokeLocalFiles("custom_connector_confirm", { context, confirm });
			setPhase("reported");
		} catch (failure) {
			const code = failure instanceof Error ? failure.message : String(failure);
			setPhase(code === "needs_reauth" ? "changed" : "error");
		}
	}

	const device = proposal.deviceName || t("connectors.requestCustomTarget");
	const title = t("connectors.requestCustomTitle", { name: manifest.name, device });
	const continuing =
		row.state === "granted" &&
		(row.continuation === "pending" || (row.continuation === "failed" && !row.continuationFailure && resume.isPending));
	const stateText = continuing ? t("connectors.customContinuation.pending") : t(`connectors.requestState.${row.state}`);
	const Glyph = row.state === "granted" ? Check : row.state === "cancelled" ? X : LockKeyhole;
	const detail = manifest.description || row.reason;
	const ref = { embedded: phase === "changed", name: proposal.deviceName, deviceId };
	const instruction = unavailable
		? t("connectors.requestCustomReadOnly")
		: reported
			? t("connectors.requestState.dispatched")
			: phase === "handoff"
				? t("connectors.requestCustomHandoffWaiting", { device })
				: canHandoff
					? t("connectors.requestCustomSameHostReady")
					: !canDecide
						? t("connectors.requestCustomConfirmOnDevice", { device })
						: "";
	const content = (
		<section
			className="custom-request-scroll"
			aria-label={t("connectors.requestCustomTools")}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: read-only scopes also need keyboard scrolling
			tabIndex={0}
		>
			{!settled && instruction ? (
				<p className="interaction-card-status" role="status">
					<DeviceText {...ref} embedded text={instruction} />
				</p>
			) : null}
			<CustomScopeIntro manifest={manifest} detail={detail} allowed={canChoose ? allowed : undefined} />
			<CustomConnectorScope
				manifest={manifest}
				{...(canChoose
					? {
							choice: {
								allowed,
								wake,
								disabled,
								toggle: (name: string) => {
									setAllowed((previous) =>
										previous.includes(name) ? previous.filter((item) => item !== name) : [...previous, name],
									);
									if (name === poll?.tool) setWake(false);
								},
								onWake: () => setWake((value) => !value),
							},
						}
					: {})}
			/>
		</section>
	);

	return (
		<InteractionCard
			as="div"
			className={settled ? "interaction-card-settled custom-request" : "interaction-card-auth custom-request"}
			title={canChoose || settled || reported ? <DeviceText {...ref} text={title} /> : manifest.name}
			label={settled ? stateText : title}
			marker={
				settled && !continuing ? (
					<span className="interaction-card-state-badge">
						<Glyph aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
						{stateText}
					</span>
				) : undefined
			}
			markerAside={settled && row.continuation !== "failed"}
			glyph={<ConnectorArtwork id={proposal.connectorId} brand={manifest.brand} size={settled ? 24 : 28} />}
		>
			{continuing ? (
				<p role="status" className="interaction-card-status">
					{stateText}
				</p>
			) : row.state === "granted" && row.continuation === "failed" ? (
				<ResumeCustomTask
					row={row}
					proposal={proposal}
					unavailable={unavailable}
					onRefresh={onRefresh}
					resume={resume}
				/>
			) : settled ? (
				<details>
					<summary>{t("connectors.requestCustomReview")}</summary>
					{content}
				</details>
			) : (
				<>
					{content}
					{phase === "changed" ? <InlineError>{t("connectors.requestCustomChanged")}</InlineError> : null}
					{phase === "error" || cancel.isError ? (
						<InlineError>
							{t(canHandoff ? "connectors.requestCustomHandoffFailed" : "connectors.requestFailed")}
						</InlineError>
					) : null}
					{phase !== "changed" && (
						<div className="interaction-card-footer">
							{canChoose && !disabled && (
								<span className="custom-request-count" aria-live="polite">
									{t("connectors.requestCustomSelected", {
										selected: allowed.length + Number(hasWakeChoice && wake),
										total: tools.length + Number(hasWakeChoice),
									})}
								</span>
							)}
							<InteractionCardActions as="div">
								{phase === "handoff" || reported || unavailable ? (
									<>
										{phase === "handoff" && (
											<Button variant="secondary" disabled={busy || !canHandoff} onClick={() => void decide("handoff")}>
												{t("connectors.requestCustomHandoffRetry")}
											</Button>
										)}
										{onRefresh && (
											<Button variant="link" onClick={() => void onRefresh()}>
												{t(phase === "handoff" ? "connectors.requestCustomRefresh" : "app.retry")}
											</Button>
										)}
									</>
								) : (
									<>
										<Button
											variant="secondary"
											loading={phase === "denying"}
											disabled={busy || !canDecide}
											onClick={() => void decide("deny")}
										>
											{t("connectors.requestDeny")}
										</Button>
										<Button
											variant={canChoose ? "primary" : "secondary"}
											loading={phase === "confirming"}
											disabled={busy || !canChoose || !allowed.length}
											onClick={() => void decide(canHandoff ? "handoff" : "allow")}
										>
											{t(canHandoff ? "connectors.requestCustomConfirmOnDesktop" : "connectors.requestAllow")}
										</Button>
									</>
								)}
							</InteractionCardActions>
						</div>
					)}
				</>
			)}
		</InteractionCard>
	);
}
