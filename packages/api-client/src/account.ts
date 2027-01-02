import type {
	ChangeHandleResponse,
	ChangePhoneRequest,
	DeleteAccountRequest,
	DeleteAccountResponse,
	DeviceInfo,
	DeviceListResponse,
	Goal,
	GoalChange,
	InviteResponse,
	MeResponse,
	NotificationPreferences,
	OnboardingStep,
	PhoneChangeCodeRequest,
	ProactivePreferences,
	PushTokenRegistration,
	SameHostChallengeResponse,
	SendCodeResponse,
	SetPasswordRequest,
	UpdateDeviceRemarkRequest,
	UpdateMeRequest,
	UpdateNotificationPreferencesRequest,
	UpdateProactivePreferencesRequest,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

export interface Inspiration {
	section?: "following" | "recommended" | "suggestion";
	publishedAt?: string;
	eventAt?: string;
	id: string;
	title: string;
	body: string;
	topic: string;
	source: string;
	kind: "idea" | "article" | "video";
	image?: string;
	date: string;
	vote: "like" | "dislike" | null;
	why: string;
	evidence: string[];
	url?: string;
	action?: string;
	prompt?: string;
	type?: "watch" | "workflow" | "connector" | "organize" | "insight";
	preview?: { title: string; rows: { label: string; text: string; url?: string }[]; note: string };
}

export interface SessionSummary {
	id: string;
	deviceId: string | null;
	deviceName: string;
	platform: string;
	appVersion: string;
	lastSeenAt: string;
	lastOnlineAt?: string | null;
	createdAt: string;
	current: boolean;
}

/** The signed-in account: profile, credentials, sessions, devices and deletion. */
export function accountEndpoints(client: ApiClient) {
	return {
		proactivePreferences(signal: AbortSignal): Promise<ProactivePreferences> {
			return client.request("/v1/me/proactive", { signal });
		},

		updateProactivePreferences(body: UpdateProactivePreferencesRequest): Promise<ProactivePreferences> {
			return client.request("/v1/me/proactive", { method: "PATCH", body });
		},

		me(signal?: AbortSignal): Promise<MeResponse> {
			return client.request("/v1/me", signal ? { signal } : {});
		},

		completeOnboarding(skippedSteps: OnboardingStep[] = []): Promise<{ conversationId: string }> {
			return client.request("/v1/me/onboarding/complete", { body: { skippedSteps } });
		},

		inspiration(signal: AbortSignal): Promise<{ items: Inspiration[] }> {
			return client.request("/v1/inspiration", { signal });
		},

		inspirationCover(id: string, signal: AbortSignal): Promise<Blob> {
			return client.request(`/v1/inspiration/${encodeURIComponent(id)}/cover`, { signal, responseType: "blob" });
		},

		rateInspiration(id: string, vote: NonNullable<Inspiration["vote"]> | "clear"): Promise<{ ok: true }> {
			return client.request(`/v1/inspiration/${encodeURIComponent(id)}`, { method: "PATCH", body: { vote } });
		},

		goals(): Promise<{ items: Goal[]; onboarding: { version: number; disabled: boolean } }> {
			return client.request("/v1/goals");
		},

		changeGoal(id: string, body: GoalChange): Promise<Goal> {
			return client.request(`/v1/goals/${encodeURIComponent(id)}`, { method: "PATCH", body });
		},

		deleteGoal(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/goals/${encodeURIComponent(id)}`, { method: "DELETE" });
		},

		transferGoal(id: string, botId: string): Promise<Goal> {
			return client.request(`/v1/goals/${encodeURIComponent(id)}/transfer`, { body: { botId } });
		},

		disableOnboarding(): Promise<{ ok: true }> {
			return client.request("/v1/me/onboarding/disable", { method: "POST" });
		},

		invite(): Promise<InviteResponse> {
			return client.request("/v1/invite");
		},

		updateMe(body: UpdateMeRequest): Promise<MeResponse> {
			return client.request("/v1/me", { method: "PATCH", body });
		},

		uploadAvatar(file: Blob): Promise<MeResponse> {
			return client.request("/v1/me/avatar", {
				raw: { bytes: file, contentType: file.type || "application/octet-stream" },
			});
		},

		setPassword(body: SetPasswordRequest): Promise<{ ok: true }> {
			return client.request("/v1/me/password", { body });
		},

		changeHandle(handle: string): Promise<ChangeHandleResponse> {
			return client.request("/v1/me/handle", { body: { handle } });
		},

		/** Without `target` the code goes to the number the account has now; with it, to the new one. */
		sendPhoneChangeCode(body: PhoneChangeCodeRequest): Promise<SendCodeResponse> {
			return client.request("/v1/me/phone/code", { body });
		},

		changePhone(body: ChangePhoneRequest): Promise<MeResponse> {
			return client.request("/v1/me/phone", { body });
		},

		sessions(): Promise<{ items: SessionSummary[] }> {
			return client.request("/v1/me/sessions");
		},

		devices(): Promise<DeviceListResponse> {
			return client.request("/v1/devices");
		},

		updateDeviceFavorite(deviceId: string, favorite: boolean): Promise<{ ok: true }> {
			return client.request(`/v1/devices/${encodeURIComponent(deviceId)}/favorite`, {
				method: "PATCH",
				body: { favorite },
			});
		},
		createSameHostChallenge(): Promise<SameHostChallengeResponse> {
			return client.request("/v1/devices/same-host/challenges", { body: {} });
		},

		updateDeviceRemark(deviceId: string, body: UpdateDeviceRemarkRequest): Promise<{ ok: true }> {
			return client.request(`/v1/devices/${encodeURIComponent(deviceId)}`, { method: "PATCH", body });
		},

		signOutDevice(deviceId: string): Promise<{ ok: true; signedOutCurrent: boolean }> {
			return client.request(`/v1/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
		},

		registerDevice(body: DeviceInfo & { installationId: string }): Promise<{ ok: true }> {
			return client.request("/v1/devices/register", { body });
		},

		registerPushToken(body: PushTokenRegistration): Promise<{ ok: true }> {
			return client.request("/v1/devices/push-token", { method: "PUT", body });
		},

		unregisterPushToken(): Promise<{ ok: true }> {
			return client.request("/v1/devices/push-token", { method: "DELETE" });
		},

		notificationPreferences(signal: AbortSignal): Promise<NotificationPreferences> {
			return client.request("/v1/me/notifications", { signal });
		},

		updateNotificationPreferences(body: UpdateNotificationPreferencesRequest): Promise<NotificationPreferences> {
			return client.request("/v1/me/notifications", { method: "PATCH", body });
		},

		/** The VAPID public key a browser needs to subscribe; null when the server has Web Push off. */
		pushKey(): Promise<{ publicKey: string | null }> {
			return client.request("/v1/push/key");
		},

		revokeSession(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/me/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
		},

		/** Step one: a code to the account's own number. */
		sendDeleteAccountCode(): Promise<SendCodeResponse> {
			return client.request("/v1/me/delete/code", { body: {} });
		},

		/** Step two: the code and the handle. The account then waits seven days; nothing is erased. */
		deleteAccount(body: DeleteAccountRequest): Promise<DeleteAccountResponse> {
			return client.request("/v1/me", { method: "DELETE", body });
		},
	};
}
