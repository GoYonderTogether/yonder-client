import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { ConnectorRequestView, CustomConnectorProposal } from "@yonder/protocol";
import { Button, ConnectorArtwork, InlineError } from "@yonder/ui-components";
import { useConnectorRequestActions, useDevices } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, LockKeyhole, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
	unavailable?: boolean;
	onRefresh?: () => Promise<ConnectorRequestView | undefined>;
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
	const { cancel, handoffLocal } = useConnectorRequestActions();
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
	const stateText = t(`connectors.requestState.${row.state}`);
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
				settled ? (
					<span className="interaction-card-state-badge">
						<Glyph aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
						{stateText}
					</span>
				) : undefined
			}
			markerAside={settled}
			glyph={<ConnectorArtwork id={proposal.connectorId} brand={manifest.brand} size={settled ? 24 : 28} />}
		>
			{settled ? (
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
