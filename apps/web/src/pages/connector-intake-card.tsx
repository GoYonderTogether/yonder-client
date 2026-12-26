import "./photo-connected.css";
import { InteractionCard } from "@yonder/chat-presentation";
import type { ConnectorIntakeCard as IntakeFacts } from "@yonder/protocol";
import { ConnectorArtwork, PhotoAlbumGlyph } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, Pause } from "lucide-react";
import { useTranslation } from "react-i18next";
import { connectorKey } from "../features/me/connectors/connector-groups.ts";
import { DeviceText } from "../features/shared/device-reference.tsx";
import { useMinute } from "./memory/memory-format.ts";
import { useIntakeWatch, watchFacts } from "./watch-subtitle.ts";

/**
 * The first message of a connector's import session (PLAN.md 4.2-G): a visible system card, drawn
 * from the server's facts only. The name comes from the catalog's label in the reader's language
 * when it is known; a connector the client does not know yet still states its id, device and range.
 * Only an intake with a reachable session is a navigation control.
 */
export function ConnectorIntakeMessageCard({
	intake,
	sessionId,
	onOpen,
}: {
	intake: IntakeFacts;
	/** The import session this card heads; the card opens it when both are given. */
	sessionId?: string;
	onOpen?: (id: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const now = useMinute();
	const watch = useIntakeWatch(sessionId);
	const facts =
		watch?.connectorId === intake.connectorId && (!watch.deviceId || watch.deviceId === intake.deviceId)
			? watchFacts(watch, now, i18n.language, t)
			: null;
	const known = connectorKey(intake.connectorId);
	const name = known ? t(`connectors.${known}.name`) : intake.name || intake.connectorId;
	const range = [
		intake.window.pastDays ? t("chat.connectorIntake.past", { count: intake.window.pastDays }) : null,
		intake.window.futureDays ? t("chat.connectorIntake.ahead", { count: intake.window.futureDays }) : null,
	]
		.filter(Boolean)
		.join(t("members.events.separator"));
	const paused = !!facts && watch?.status === "paused";
	const details = [intake.deviceName, range, facts?.device].filter(Boolean).join(" · ");
	const status = facts?.state ?? facts?.result;
	const context = !facts?.state ? facts?.checked : null;
	const open = onOpen && sessionId ? () => onOpen(sessionId) : undefined;
	if (intake.connectorId === "apple-photos" && !paused && !status && !context) {
		const isZh = i18n.language?.toLowerCase().startsWith("zh") ?? false;
		const title = isZh ? "已连接 Apple 相册" : "Connected Apple Photos";
		const label = details ? `${title} · ${details}` : title;
		return (
			<InteractionCard
				as="div"
				data-connector-intake-card
				className="photo-connected"
				onOpen={open}
				title={
					<>
						{isZh ? "已连接 " : "Connected "}
						<span>{isZh ? "Apple 相册" : "Apple Photos"}</span>
					</>
				}
				label={label}
				glyph={<PhotoAlbumGlyph />}
			>
				{details ? <span className="sr-only">{details}</span> : null}
			</InteractionCard>
		);
	}
	return (
		<InteractionCard
			className="interaction-card-preview"
			as="div"
			data-connector-intake-card
			title={name}
			glyph={<ConnectorArtwork id={intake.connectorId} brand={intake.connectorId.replace(/^custom:/, "")} size={32} />}
			detail={<DeviceText embedded={!!open} name={intake.deviceName} text={details} deviceId={intake.deviceId} />}
			{...(!open && { label: name })}
			markerAside
			marker={
				open || paused ? (
					<span className="inline-flex items-center gap-[var(--spacing-2)]">
						{paused ? <WatchPaused /> : null}
						{open ? <ChevronRight aria-hidden size={ICON_SIZE.sm} /> : null}
					</span>
				) : null
			}
			onOpen={open}
		>
			{!paused && (status || context) ? (
				<span className="interaction-card-status flex flex-wrap items-baseline justify-between gap-x-[var(--spacing-3)] gap-y-[var(--spacing-1)] border-t border-[var(--color-border-subtle)] pt-[var(--spacing-3)]">
					{status ? <span className="font-medium text-[var(--color-text-primary)]">{status}</span> : null}
					{context ? <span>{context}</span> : null}
				</span>
			) : null}
		</InteractionCard>
	);
}

export function WatchPaused() {
	const { t } = useTranslation();
	return (
		<span className="inline-flex items-center gap-[var(--spacing-1)] text-caption font-medium text-[var(--color-text-secondary)]">
			<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-warning-subtle)] text-[var(--color-warning)]">
				<Pause size={12} fill="currentColor" aria-hidden />
			</span>
			{t("tasks.paused")}
		</span>
	);
}
