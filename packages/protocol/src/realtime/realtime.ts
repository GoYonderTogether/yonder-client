/**
 * The realtime channel: one WebSocket per client, server-pushed events. A client never polls to
 * ask "did anything change" — the server says so (08-前端缓存和同步 第一节).
 */

import type { AgentCard } from "../cards/agent-card.ts";
import type { Conversation, Message, Run } from "../chat/chat.ts";
import type { Schedule } from "../chat/schedule.ts";
import type { SubtaskSummary } from "../chat/subtask.ts";
import type { ConnectorBrowserCapabilities } from "../connectors/browser.ts";
import type {
	ConnectorAccessMode,
	ConnectorCommand,
	ConnectorGrant,
	ConnectorRequestView,
} from "../connectors/connectors.ts";
import type { CustomCallRequest, CustomCallResult, CustomEventBatch } from "../connectors/custom.ts";
import type { DesktopPermissions } from "../connectors/desktop.ts";
import type {
	DeviceLanEndpoint,
	DeviceLanPeerCandidate,
	DeviceLanPeerLink,
	HostBridgeTarget,
	LocalConfirmRequestPayload,
} from "../devices/links.ts";
import type {
	MeetingLiveCaptionChanged,
	MeetingLiveItemAdded,
	MeetingLiveSourcesChanged,
	MeetingLiveStateChanged,
} from "../meetings/live-sources.ts";
import type { FriendRequest } from "../member/friend-request.ts";
import type { Member } from "../member/member.ts";
import type { ChatGptRequest } from "../models/chatgpt.ts";
import type {
	DeviceLocalRelayRequest,
	DeviceModelEndpoint,
	DeviceModelError,
	DeviceModelRequest,
} from "../models/device-provider.ts";
import type { MessageNotification } from "../notifications/notifications.ts";
import type { QuotaResponse } from "../quota/quota.ts";

import type { DeviceWebReadInput, DeviceWebReadResult } from "./device-web.ts";
export type DeviceDiagnosticsAction = "status" | "logs" | "update";
export type DeviceDiagnosticsUpdatePolicy = "after_idle" | "install_now";

export type ClientEvent =
	| { type: "web_read.ready"; version: 1 }
	| { type: "web_read.result"; requestId: string; result: DeviceWebReadResult }
	| { type: "device_diagnostics.ready"; enabled: boolean }
	| ({ type: "device_diagnostics.result"; requestId: string } & (
			| { ok: true; result: Record<string, unknown> }
			| { ok: false }
	  ))
	| { type: "ping"; at: string }
	| { type: "ack"; lastEventId: string }
	/**
	 * Where this device is: whether its window is in front of the person, and which conversation it
	 * shows. A socket that never reports is treated as background, and the server forgets every report
	 * when it restarts. A foreground report can suppress push on that installation while it shows
	 * the matching conversation. Realtime clients decide locally whether to display a system alert.
	 * Send one when the window gains or loses focus and when the open conversation changes.
	 */
	| { type: "presence"; foreground: boolean; conversationId?: string }
	/** A device advertising the device-model wire reports its endpoints here. */
	| { type: "device_model.ready"; endpoints: DeviceModelEndpoint[]; chatgpt?: true }
	| { type: "connector.ready"; connectionIds: string[] }
	/** `toolsVersion` is the device's connector command version; a device that omits it is V1. */
	| {
			type: "connector.ready";
			connections: (ConnectorBrowserCapabilities & {
				id: string;
				revision: number;
				toolsVersion?: number;
				accessMode?: ConnectorAccessMode;
				desktopPermissions?: DesktopPermissions;
			})[];
	  }
	/** A custom connector's device reports it stored the package and confirmed the entry hash (03 §3). */
	| {
			type: "connector.custom.ready";
			allowedTools?: string[];
			recordEvents?: string[];
			allowWake?: boolean;
			connectionId: string;
			slug: string;
			entrySha256: string;
			revision: number;
	  }
	/** The device's answer to one `connector.custom.call`; refused when it names no live call it was given. */
	| ({ type: "connector.custom.result" } & CustomCallResult)
	/** One batch from polling a custom package; the cursor advances only after the server's ack. */
	| ({ type: "connector.event"; pollOutcome?: "quiet" | "failed" } & CustomEventBatch)
	/** Separate discriminator prevents an excerpt-only server from acknowledging full records. */
	| ({ type: "connector.record" } & CustomEventBatch)
	/** The device answers one relayed provider call: a head, then body parts, then an end. */
	| { type: "provider.relay.head"; relayId: string; status: number; contentType?: string }
	| { type: "provider.relay.chunk"; relayId: string; part: string }
	| { type: "provider.relay.end"; relayId: string; error?: string }
	| { type: "provider.relay.ready"; endpoints: DeviceModelEndpoint[] }
	| { type: "provider.relay.head"; mode: "device-local"; relayId: string; status: number; contentType?: string }
	| { type: "provider.relay.chunk"; mode: "device-local"; relayId: string; seq: number; part: string }
	| {
			type: "provider.relay.end";
			mode: "device-local";
			relayId: string;
			nextSeq: number;
			error?: DeviceModelError;
			stage?: "headless" | "desktop" | "astra";
			fault?: "frame_bytes" | "total_bytes" | "part_count" | "sse" | "idle" | "astra_frame_bytes" | "astra_sse";
	  }
	/**
	 * A terminal job (started by `shell`, or found on restart) ended. The device reports it once; the
	 * server turns it into one `【事件 · 终端】` for the owning Bot (TOOLS-V3 §4).
	 */
	| { type: "host_bridge.ready"; port: number; bridgeId: string }
	| { type: "host_bridge.stopped" }
	| { type: "host_bridge.attested"; challengeId: string; bridgeId: string }
	| { type: "lan.announce"; tlsFingerprint: string; endpoints: DeviceLanEndpoint[] }
	| { type: "lan.peers.report"; peers: DeviceLanPeerLink[] }
	| {
			type: "shell.job.finished";
			connectionId: string;
			jobId: string;
			/** The first 80 characters of the command, so the event names what finished. */
			command: string;
			status: "done" | "killed" | "lost";
			/** Absent where no `.exit` record survives (`lost`), never faked as 0. */
			exitCode?: number | null;
			elapsedMs: number;
			/** The log's tail, bounded by the device (16 KiB). */
			outputTail: string;
	  };

/** Events this slice actually sends. A member change is what makes a second tab update. */
export type ServerEvent =
	| {
			type: "web_read.request";
			requestId: string;
			deviceId: string;
			expiresAt: string;
			input: DeviceWebReadInput;
			eventId: string;
			at: string;
	  }
	| { type: "web_read.cancel"; requestId: string; eventId: string; at: string }
	| {
			type: "device_diagnostics.request";
			requestId: string;
			action: DeviceDiagnosticsAction;
			policy?: DeviceDiagnosticsUpdatePolicy;
			expiresAt: number;
			eventId: string;
			at: string;
	  }
	/** The device-model wire: the device discovers or infers, then POSTs numbered batches back. */
	| (DeviceModelRequest & { eventId: string; at: string })
	| (ChatGptRequest & { eventId: string; at: string })
	| { type: "device_model.cancel"; requestId: string; eventId: string; at: string }
	| { type: "friend_request.updated"; eventId: string; at: string; request: FriendRequest }
	| { type: "connectors.changed"; eventId: string; at: string }
	| { type: "connector.command"; eventId: string; at: string; command: ConnectorCommand }
	| { type: "connector.command.cancelled"; eventId: string; at: string; commandId: string }
	/** A connector request changed state; every endpoint patches the card from this payload. */
	| { type: "connector_request.updated"; eventId: string; at: string; request: ConnectorRequestView }
	| { type: "agent-card.updated"; eventId: string; at: string; card: AgentCard }
	/** Sent only to the target device's sessions: store these grants locally, then report `connector.ready`. */
	| {
			type: "connector.grant.request";
			eventId: string;
			at: string;
			requestId: string;
			dispatchSeq?: number;
			grants: ConnectorGrant[];
	  }
	| { type: "device.page.suggested"; page: string; eventId: string; at: string }
	| { type: "device.update.available"; eventId: string; at: string }
	| { type: "devices.changed"; eventId: string; at: string }
	| { type: "conversation.updated"; eventId: string; at: string; conversation: Conversation }
	| { type: "conversation.state_changed"; eventId: string; at: string; conversationId: string; itemId?: string }
	/** The conversation left this account's list: drop it, with its messages and any open view. */
	| { type: "conversation.removed"; eventId: string; at: string; conversationId: string }
	| { type: "member.updated"; eventId: string; at: string; member: Member }
	/** The member is gone (a deleted Bot): drop it wherever a client is still showing it. */
	| { type: "member.removed"; eventId: string; at: string; memberId: string }
	| { type: "quota.updated"; eventId: string; at: string; quota: QuotaResponse }
	/** The published catalog was edited: the client refetches it when the version differs. */
	| { type: "quota.config_changed"; eventId: string; at: string; version: number }
	| { type: "message.created" | "message.updated"; eventId: string; at: string; message: Message }
	/** A row the client may hold is gone (a run's empty output slot): drop it by id. */
	| { type: "message.removed"; eventId: string; at: string; conversationId: string; messageId: string }
	| { type: "notification.created"; eventId: string; at: string; notification: MessageNotification }
	| { type: "run.updated"; eventId: string; at: string; run: Run }
	| { type: "subtask.updated"; eventId: string; at: string; subtask: SubtaskSummary }
	| { type: "schedule.changed"; eventId: string; at: string; schedule: Schedule }
	| { type: "goals.changed"; eventId: string; at: string }
	/** Timeline days and/or memory file paths changed. */
	| { type: "memory.changed"; eventId: string; at: string; dates?: string[]; paths?: string[]; source?: "connector" }
	| { type: "session.revoked"; eventId: string; at: string; sessionId: string }
	/** Sent only to the bound device's sessions: make this HTTP call locally and stream it back. */
	| {
			type: "provider.relay.request";
			eventId: string;
			at: string;
			relayId: string;
			url: string;
			headers: Record<string, string>;
			body: string;
	  }
	| ({ type: "provider.relay.request"; eventId: string; at: string; relayId: string } & DeviceLocalRelayRequest)
	| { type: "provider.relay.cancel"; eventId: string; at: string; relayId: string; mode?: "device-local" }
	/**
	 * Sent only to the target device's sessions: start the package's entry without a shell, pass
	 * `args` as JSON on stdin, and answer with `connector.custom.result` (03 §4).
	 */
	| { type: "connector.custom.call"; eventId: string; at: string; call: CustomCallRequest }
	/** The server accepted one event batch; the device may now advance its cursor (03b). */
	| { type: "connector.event.ack"; eventId: string; at: string; connectionId: string; batchId: string }
	/** A recording in progress changed state anywhere; every device's panel follows it (DESIGN 4.2). */
	| ({ type: "meeting.live.state"; eventId: string; at: string } & MeetingLiveStateChanged)
	/** A device joined, changed role or left. */
	| ({ type: "meeting.live.source"; eventId: string; at: string } & MeetingLiveSourcesChanged)
	/** A photo, video clip or transcript segment reached the recording. */
	| ({ type: "meeting.live.item"; eventId: string; at: string } & MeetingLiveItemAdded)
	| { type: "host_bridge.candidates"; eventId: string; at: string; targets: HostBridgeTarget[] }
	| {
			type: "host_bridge.challenge";
			eventId: string;
			at: string;
			challengeId: string;
			webSessionId: string;
			webOrigin: string;
			webTokenHash: string;
			expiresAt: string;
	  }
	| { type: "host_bridge.focus_allow"; eventId: string; at: string; focusNonce: string; expiresAt: string }
	| {
			type: "device.link.updated";
			eventId: string;
			at: string;
			sameHostDeviceIds: string[];
			lanPeers: DeviceLanPeerLink[];
	  }
	| { type: "lan.candidates"; eventId: string; at: string; peers: DeviceLanPeerCandidate[] }
	| { type: "local_confirm.requested"; eventId: string; at: string; request: LocalConfirmRequestPayload }
	| ({ type: "meeting.live.caption"; eventId: string; at: string } & MeetingLiveCaptionChanged);

export type ServerEventType = ServerEvent["type"];

/** `wss://…/v1/realtime?token=<accessToken>`; the token is validated during the handshake. */
export const REALTIME_PATH = "/v1/realtime";

/** Heartbeat interval the server sends at, and the client mirrors. */
export const REALTIME_HEARTBEAT_MS = 30_000;

/** Close codes the client acts on. */
export const REALTIME_CLOSE_UNAUTHORIZED = 4401;
export const REALTIME_CLOSE_SESSION_REVOKED = 4403;
