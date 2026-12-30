/**
 * `@yonder/ui-data` — layer 4. Server state, its cache, the realtime channel, and the platform
 * seams a feature needs (storage, tokens, theme, language).
 *
 * A feature module calls these hooks. It never calls `fetch`, never builds a cache key string, and
 * never copies server data into component or store state.
 */

export type {
	Endpoints,
	ExternalApproval,
	ExternalConnector,
	Inspiration,
	SessionSummary,
	UsageRunFilter,
} from "@yonder/api-client";
// Re-exported so a feature can branch on a failure without depending on the HTTP client package.
export { ApiError, isStorageLimitError, NetworkError } from "@yonder/api-client";

export type { SessionState, SessionStatus } from "./auth/session-store.ts";
export { useSessionStore } from "./auth/session-store.ts";
export {
	useBot,
	useChangeHandle,
	useDeleteAccount,
	useHealth,
	useMe,
	usePerson,
	usePhoneChange,
	useRevokeSession,
	useSessions,
	useSetPassword,
	useSignOut,
	useUpdateMe,
	useUploadAvatar,
} from "./hooks/account.ts";
export { useAgentCard, useAgentCardActions } from "./hooks/agent-cards.ts";
export { useBotSoul, useSaveBotSoul } from "./hooks/bot-soul.ts";
export { useBotStatus } from "./hooks/bot-status.ts";
export {
	ownedBots,
	useDeleteBot,
	useUpdateBot,
	useUploadBotAvatar,
} from "./hooks/bots.ts";
export {
	useChannelActions,
	useChannelAttempt,
	useChannelConversations,
	useChannelMessages,
	useChannels,
} from "./hooks/channels.ts";
export type { CachedMessage } from "./hooks/chat.ts";
export { useConversations, useMessages, useRunActions, useSendMessage, useStopReply } from "./hooks/chat.ts";
export type { OutgoingFile } from "./hooks/chat-outbox.ts";
export { useBillingActions, useBillingCatalog, useWechatWebActions, useWechatWebEnabled } from "./hooks/commerce.ts";
export { useCompactConversation } from "./hooks/compact.ts";
export {
	useConnectorFollowUps,
	useConnectorRequest,
	useConnectorRequestActions,
	useConnectorRequestDevices,
} from "./hooks/connector-requests.ts";
export {
	useConnectorActions,
	useConnectorCatalog,
	useConnectors,
	useExternalApprovals,
	useExternalConnectors,
} from "./hooks/connectors.ts";
export { useContactActions, useContactSearch, useContacts } from "./hooks/contacts.ts";
export {
	useConversationListActions,
	useMarkConversationRead,
	useResetBotConversation,
	useSetConversationMuted,
} from "./hooks/conversation-state.ts";
export {
	useDeviceRegistration,
	useDevices,
	useSignOutDevice,
	useUpdateDeviceFavorite,
	useUpdateDeviceRemark,
} from "./hooks/devices.ts";
export { useFriendRequest, useFriendRequestActions, useFriendRequests } from "./hooks/friend-requests.ts";
export { useChangeGoal, useGoals, useRemoveGoal } from "./hooks/goals.ts";
export { useGroupActions } from "./hooks/groups.ts";
export {
	useActiveBotSubtasks,
	useCreateItem,
	useItem,
	useItemActions,
	useItemSession,
	useItems,
	useRenameItemSession,
} from "./hooks/items.ts";
export { useMailAccounts, useMailActions, useMailProviders } from "./hooks/mail.ts";
export {
	meetingAccessLost,
	useMeeting,
	useMeetingActions,
	useMeetingOfflineMerge,
	useMeetingSpeaker,
	useMeetings,
} from "./hooks/meetings.ts";
export { useMemberProfile, usePublicMemberProfile } from "./hooks/members.ts";
export {
	useEntityProfile,
	useMemoryActions,
	useMemoryDays,
	useMemoryFile,
	useMemoryFileActions,
	useMemoryFileRevisions,
	useMemoryFiles,
	useMemoryFolders,
} from "./hooks/memory.ts";
export { useDeleteMessage, useForwardMessage, useMessageFeedback, useRecallMessage } from "./hooks/message-actions.ts";
export type { ModelChoice } from "./hooks/model-choices.ts";
export { defaultChoiceId, findModelChoice, modelChoices, orderedModelIds } from "./hooks/model-choices.ts";
export { useNotificationPreferences, useUpdateNotificationPreferences } from "./hooks/notifications.ts";
export { usePrivacy, useUpdatePrivacy } from "./hooks/privacy.ts";
export {
	useModelPolicy,
	useProviderActions,
	useProviderActivity,
	useProviders,
	useSaveModelPolicy,
} from "./hooks/providers.ts";
export { useQuestionCardAction, useQuestionCardLocalHandoff } from "./hooks/question-cards.ts";
export {
	useInvite,
	usePointsCheckout,
	useQuota,
	useQuotaConfig,
	useQuotaLedger,
	useResetQuota,
	useResolvedInvite,
	useSetQuotaAutoReset,
	useStorageQuota,
	useUsageOverview,
	useUsageRunCalls,
	useUsageRuns,
} from "./hooks/quota.ts";
export { useRecord, useRecordActions, useRecords, useRecordTags } from "./hooks/records.ts";
export {
	sceneOf,
	useProviderReferences,
	useProviderTest,
	useSceneActions,
	useSceneModels,
	useTaskSessionModel,
	useTaskSessionModelActions,
	useTaskSessionModelSaving,
} from "./hooks/scenes.ts";
export { useSchedule, useScheduleActions, useSchedules } from "./hooks/schedules.ts";
export { useSkill, useSkillActions, useSkillFile, useSkills } from "./hooks/skills.ts";
export { type ReleaseChannel, type UpdateChannel, useUpdateChannel } from "./hooks/update-channel.ts";
export { useReviewQueuedAttachment } from "./hooks/use-review-queued-attachment.ts";
export { useOutwardActions, useStartBotChat, useVisitActions } from "./hooks/visits.ts";
export { useWatches } from "./hooks/watches.ts";
export {
	AvatarImageTooLargeError,
	encodeSmallerImage,
	IMAGE_PREPARE_MAX_BYTES,
	imageSize,
	preserveImage,
} from "./image-encoding.ts";
export type { LocaleControl, ThemeControl } from "./preferences/preferences.ts";
export {
	readLocale,
	readStyleChoice,
	readThemeChoice,
	useLocalePreference,
	useTheme,
} from "./preferences/preferences.ts";
export { CACHE_STORAGE_KEY, clearQueryCache } from "./query/client.ts";
export { keys } from "./query/keys.ts";
export type { DataContextValue, DataProviderProps } from "./query/provider.tsx";
export { DataProvider, useApi, useData, useDataQueryClient } from "./query/provider.tsx";
export type { ConnectionStatus, RealtimeHandlers, RealtimeOptions } from "./realtime/connection.ts";
export { RealtimeConnection } from "./realtime/connection.ts";
export { applyServerEvent } from "./realtime/events.ts";
export { applyLiveItemAdded } from "./realtime/live-scene-cache.ts";
export type { PresenceReporter } from "./realtime/presence.ts";
export { usePresenceReport } from "./realtime/presence.ts";
export { useRealtimeSync } from "./realtime/use-realtime-sync.ts";
export {
	attachmentCacheKey,
	chatCacheGeneration,
	chatCacheKeys,
	outboxCacheKey,
	readChatCache,
	removeChatCache,
	updateChatCache,
	writeChatCache,
} from "./storage/chat-cache.ts";
export type { Storage } from "./storage/index.ts";
export { createDefaultStorage, createMemoryStorage } from "./storage/index.ts";
export { clearInvite, readInvite, saveInvite } from "./storage/invite.ts";
export type { MediaDownload, MediaResource, MediaVariant } from "./storage/media-cache.ts";
export { loadMedia, onMediaInvalidated } from "./storage/media-cache.ts";
