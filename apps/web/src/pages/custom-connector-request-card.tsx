import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { ConnectorRequestView } from "@yonder/protocol";
import { Badge, Button, InlineError } from "@yonder/ui-components";
import { useConnectorRequestActions, useDevices } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, LockKeyhole, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConnectorArtwork } from "../features/me/connectors/connector-artwork.tsx";
import { DeviceText } from "../features/shared/device-reference.tsx";
import { customConnectorsSupported } from "../lib/custom-connectors-runtime.tsx";
import { focusSameHostDesktop } from "../lib/host-bridge-runtime.tsx";
import { isTauri } from "../lib/keychain.ts";
import { invokeLocalFiles, useLocalFilesContext } from "../lib/local-files.ts";

type Proposal = NonNullable<ConnectorRequestView["proposal"]>;

/**
 * A Bot-written connector's card (20261128-people-archive 03 §2). It is a confirm card like the
 * built-in one, but the tap that matters is on the target device: the server refuses an in-app
 * allow (`custom_confirm_on_device`), and the device writes its grant only after checking that the
 * entry on disk hashes to what this card shows. The confirm button therefore appears only in the
 * main window of the target device, and uses the device's own confirmation command — the same
 * local-write-then-report step the built-in flow ends in.
 */
export function CustomConnectorRequestCard({ row, onRefresh }: { row: ConnectorRequestView; onRefresh?: () => void }) {
	const proposal = row.proposal as Proposal;
	return (
		<GrantCard
			key={JSON.stringify([row.id, proposal.revision, proposal.entrySha256])}
			row={row}
			proposal={proposal}
			onRefresh={onRefresh}
		/>
	);
}
function GrantCard({
	row,
	proposal,
	onRefresh,
}: {
	row: ConnectorRequestView;
	proposal: Proposal;
	onRefresh: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const { tools, poll } = proposal.manifest;
	const [allowed, setAllowed] = useState(() => tools.filter((tool) => tool.mode === "query").map((tool) => tool.name));
	const [wake, setWake] = useState(false);
	const context = useLocalFilesContext();
	// A custom proposal is confirmed on its device before the server creates the connection row, so
	// the card normally names none: the device then makes the id itself and its ready report creates
	// the row with it (03 §3). A connection the card does name is reused.
	const connectionId = row.connectionIds[0];
	const [phase, setPhase] = useState<"idle" | "confirming" | "reported" | "handoff" | "changed" | "error">("idle");
	const settled = row.state !== "pending" && row.state !== "dispatched";
	const { cancel, handoffLocal } = useConnectorRequestActions();
	const devices = useDevices({ enabled: !settled && !isTauri() });
	const busy = phase === "confirming" || cancel.isPending || Boolean(handoffLocal?.isPending);
	const onTarget = context !== null && proposal.deviceId === context.deviceId;
	const canDirectConfirm = onTarget && customConnectorsSupported();
	const sameHostConnected =
		!canDirectConfirm &&
		!isTauri() &&
		Boolean(
			devices.data?.items.some(
				(item) =>
					item.id === proposal.deviceId && item.status === "online" && item.topology?.sameHostWithCurrent === true,
			),
		);
	const Glyph = row.state === "granted" ? Check : row.state === "cancelled" ? X : LockKeyhole;
	const canChoose = canDirectConfirm || sameHostConnected;
	const polling = poll && allowed.includes(poll.tool);
	async function confirm() {
		if (busy || !allowed.length || !canChoose || settled || (phase !== "idle" && phase !== "error")) return;
		if (sameHostConnected && proposal.deviceId) {
			setPhase("confirming");
			try {
				const handoff = await handoffLocal.mutateAsync({
					id: row.id,
					body: {
						deviceId: proposal.deviceId,
						revision: proposal.revision,
						entrySha256: proposal.entrySha256,
						allowedTools: allowed,
						allowWake: Boolean(polling && wake),
					},
				});
				if (handoff.bridgePort && handoff.focusNonce) {
					void focusSameHostDesktop(handoff.bridgePort, handoff.focusNonce);
				}
				setPhase("handoff");
			} catch {
				setPhase("error");
			}
			return;
		}
		if (!context) return;
		setPhase("confirming");
		try {
			// The shell re-reads the package, checks the hash against this card's value, writes the
			// grant at the proposal's revision and emits `connector.custom.ready`, which the runtime
			// forwards on the socket. The revision is the card's own: a re-proposal after a hash change
			// confirms the next revision, and guessing 1 would be refused.
			await invokeLocalFiles("custom_connector_confirm", {
				context,
				confirm: {
					...(connectionId ? { connectionId } : {}),
					revision: proposal.revision,
					slug: proposal.slug,
					entrySha256: proposal.entrySha256,
					allowedTools: allowed,
					pollTool: poll?.tool,
					allowWake: Boolean(polling && wake),
				},
			});
			setPhase("reported");
		} catch (failure) {
			// A hash mismatch is the one refusal the owner must act on: re-propose, then confirm again.
			const code = failure instanceof Error ? failure.message : String(failure);
			setPhase(code === "needs_reauth" ? "changed" : "error");
		}
	}

	const name = t("connectors.requestCustomTitle", { name: proposal.manifest.name, device: proposal.deviceName ?? "" });
	const stateText = t(`connectors.requestState.${row.state}`);
	const title = name;
	const source = devices.data?.items.find((item) => item.id === proposal.deviceId);
	const ref = {
		embedded: phase === "changed",
		name: proposal.deviceName,
		device: source,
		status:
			devices.data?.snapshotUnavailable || devices.isError || devices.isPaused || settled || isTauri()
				? undefined
				: source?.status,
	};
	return (
		<InteractionCard
			as="div"
			className={settled ? "interaction-card-settled" : "interaction-card-auth"}
			title={<DeviceText {...ref} text={title} />}
			label={settled ? stateText : title}
			detail={proposal.manifest.description || row.reason || undefined}
			marker={
				settled ? (
					<span className="interaction-card-state-badge">
						<Glyph aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
						{stateText}
					</span>
				) : undefined
			}
			markerAside={settled}
			glyph={<ConnectorArtwork id={proposal.connectorId} brand={proposal.manifest.brand} size={settled ? 24 : 28} />}
		>
			{!settled ? (
				<fieldset
					className="interaction-card-choices"
					aria-label={t("connectors.requestCustomTools")}
					disabled={busy || phase === "reported" || phase === "handoff" || phase === "changed" || !canChoose}
				>
					{tools.map((tool) => {
						const selected = allowed.includes(tool.name);
						const prefix =
							tool.mode === "act"
								? `${t("connectors.requestCustomWrite")} · `
								: tool.name === poll?.tool
									? `${t("connectors.requestCustomPoll")} · `
									: "";
						const text = `${prefix}${tool.description || tool.name}`;
						return canChoose ? (
							<label
								data-focus-frame
								key={tool.name}
								className={`interaction-card-choice${selected ? " interaction-card-choice-selected" : ""}`}
							>
								<input
									data-focus-proxy
									className="mt-[var(--spacing-1)] shrink-0 accent-[var(--color-accent)]"
									type="checkbox"
									checked={selected}
									onChange={() => {
										setAllowed(selected ? allowed.filter((name) => name !== tool.name) : [...allowed, tool.name]);
										if (tool.name === poll?.tool) setWake(false);
									}}
								/>
								<span>{text}</span>
							</label>
						) : (
							<div key={tool.name} className="interaction-card-choice">
								<span aria-hidden className="interaction-card-choice-dot" />
								<span>{text}</span>
							</div>
						);
					})}
					{canChoose && polling ? (
						<label
							data-focus-frame
							className={wake ? "interaction-card-choice interaction-card-choice-selected" : "interaction-card-choice"}
						>
							<input
								data-focus-proxy
								className="mt-[var(--spacing-1)] shrink-0 accent-[var(--color-accent)]"
								type="checkbox"
								checked={wake}
								onChange={() => setWake(!wake)}
							/>
							{t("connectors.requestCustomWake")}
						</label>
					) : null}
				</fieldset>
			) : null}
			{!settled && (
				<>
					{!canChoose ? (
						<p className="interaction-card-status" role="status">
							<DeviceText
								{...ref}
								text={t("connectors.requestCustomConfirmOnDevice", { device: proposal.deviceName ?? "" })}
							/>
						</p>
					) : sameHostConnected && phase !== "handoff" ? (
						<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
							<Badge tone="accent">{t("connectors.requestSameHostBadge")}</Badge>
							<span className="interaction-card-status">
								<DeviceText
									{...ref}
									text={t("connectors.requestCustomSameHostReady", { device: proposal.deviceName ?? "" })}
								/>
							</span>
						</div>
					) : phase === "handoff" ? (
						<p className="interaction-card-status" role="status">
							<DeviceText
								{...ref}
								text={t("connectors.requestCustomHandoffWaiting", { device: proposal.deviceName ?? "" })}
							/>
						</p>
					) : null}
					{phase === "changed" ? <InlineError>{t("connectors.requestCustomChanged")}</InlineError> : null}
					{phase === "error" || cancel.isError ? (
						<InlineError>
							{t(sameHostConnected ? "connectors.requestCustomHandoffFailed" : "connectors.requestFailed")}
						</InlineError>
					) : null}
					<div className="interaction-card-footer interaction-card-footer-end">
						<InteractionCardActions as="div">
							{phase === "handoff" ? (
								<>
									<Button
										variant="secondary"
										disabled={busy}
										onClick={() => {
											setPhase("idle");
											void confirm();
										}}
									>
										{t("connectors.requestCustomHandoffRetry")}
									</Button>
									{onRefresh ? (
										<Button variant="link" onClick={onRefresh}>
											{t("app.retry")}
										</Button>
									) : null}
								</>
							) : phase === "reported" ? (
								<>
									<span className="interaction-card-status self-center" role="status">
										{t("connectors.requestState.dispatched")}
									</span>
									{onRefresh ? (
										<Button variant="link" onClick={onRefresh}>
											{t("app.retry")}
										</Button>
									) : null}
								</>
							) : phase !== "changed" ? (
								<>
									<Button
										variant="secondary"
										loading={cancel.isPending}
										disabled={busy}
										onClick={() => cancel.mutate(row.id)}
									>
										{t("connectors.requestDeny")}
									</Button>
									{canChoose ? (
										<Button
											variant="primary"
											loading={phase === "confirming"}
											disabled={busy || !allowed.length}
											onClick={() => void confirm()}
										>
											{t(
												phase === "error"
													? "connectors.requestRetry"
													: sameHostConnected
														? "connectors.requestCustomConfirmOnDesktop"
														: "connectors.requestAllow",
											)}
										</Button>
									) : null}
								</>
							) : null}
						</InteractionCardActions>
					</div>
				</>
			)}
		</InteractionCard>
	);
}
