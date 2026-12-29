import type { ModelEffort } from "../models/provider.ts";

/**
 * A member is either a person or a Bot; the chat platform only knows members (架构-03 第 1 条).
 * `id` is internal and never shown; `handle` is private to the signed-in person. Outside the owner's record,
 * the wire field named `handle` carries a card reference for routing.
 */
export type MemberKind = "person" | "bot";

export interface Member {
	/** `mem_…` or `bot_…`, ULID-shaped so it sorts by creation time. */
	id: string;
	kind: MemberKind;
	/** Private ID on the authenticated person; an opaque card reference for other members. */
	handle: string;
	/** Shareable reference for the signed-in person. Never substitute the private ID. */
	cardRef?: string;
	displayName: string;
	/** Private display preferences for a Bot, returned only to its owner. */
	nicknames?: string[];
	selectedNickname?: string | null;
	botRoleLabel?: string | null;
	/** What this Bot answers with (an own provider id or a platform model id); null follows the default. Owner only. */
	modelChoice?: string | null;
	/** The Bot's own ordered choices, starting with its primary model. Owner only. */
	modelOrder?: string[] | null;
	/** Ordered subtask allowlist, default first. Null inherits the account's selection. */
	subtaskModelOrder?: string[] | null;
	modelEffort?: ModelEffort | null;
	/** Null permits all models. */
	allowedModelChoices?: string[] | null;
	/** Content-addressed: the `v` query parameter changes when the image changes. */
	avatarUrl: string | null;
	avatarColor?: string | null;
	bio: string | null;
	/** The Bot's owner member id; null for a person. */
	ownerId: string | null;
	/** True for the account's one default Bot, which cannot be deleted (15-Bot生命周期). */
	isDefault: boolean;
	createdAt: string;
	/** Increments on every change; a client with an older copy replaces it. */
	version: number;
}

/** What `/v1/me` answers. The bot is here because every account has a primary Bot. */
export interface MeResponse {
	/** Original Bot setup is still pending, including accounts created on the download site. */
	onboardingRequired?: boolean;
	/** Account owner only. MM-DD, null if unset. Older servers omit this field. */
	birthday?: string | null;
	member: Member;
	bot: Member;
	signInMethods: SignInMethodSummary[];
	/** True once a password exists. Explicit, so the interface never has to infer it. */
	hasPassword: boolean;
	/** Whether the private ID may be changed now (架构-03: first change free, then every 30 days). */
	handleChange: HandleChange;
	settings: MemberSettings;
}

export interface HandleChange {
	canChange: boolean;
	/** When the next change opens; null while a change is allowed. */
	nextChangeAt: string | null;
}

/** Every way the account can sign in, one entry per bound method. */
export type SignInMethodSummary =
	| {
			channel: "sms";
			/** Only the last four digits; the full number never leaves the server after sign-in. */
			masked: string;
			boundAt: string;
	  }
	| {
			/** A WeChat mini program identity. The open id is never sent to a client. */
			channel: "wechat";
			boundAt: string;
	  };

/** `POST /v1/me/handle`. */
export interface ChangeHandleRequest {
	handle: string;
}

export interface ChangeHandleResponse {
	me: MeResponse;
	oldHandle: string;
	/** Until then the old handle is kept for this member and nobody else can take it. */
	oldHandleRedirectUntil: string;
	nextChangeAt: string;
}

export type ThemePreference = "system" | "light" | "dark";
export type LocalePreference = "zh-CN" | "en";

export interface MemberSettings {
	locale: LocalePreference;
	theme: ThemePreference;
}

/**
 * Who may find and see the person's card (19 第四节). Three switches, nothing else. A Bot's card
 * follows its owner's switches. All three start on: a card is meant to be found and shared.
 */
export interface PrivacySettings {
	/** A stranger can find this person using a shared card code. */
	searchable: boolean;
	/** Signed-in people can open the card at `/@cardRef`. */
	cardForUsers: boolean;
	/** People who are not signed in can open the card through its link. */
	cardPublicLink: boolean;
}

/** `PATCH /v1/me/privacy`. Only the switches present change. */
export type UpdatePrivacyRequest = Partial<PrivacySettings>;

/**
 * What a person's namecard says beyond who they are. The name, card reference, avatar and one-line bio
 * belong to the member and are never stored here a second time. Every field is optional, and the
 * owner approves each one before it is published.
 */
export interface NamecardFields {
	/** One short paragraph, read on the card's own page. 300 characters is one screen. */
	about?: string;
	city?: string;
	/** Titles only, at most five. The small card shows the first three. */
	projects?: string[];
	/** An image attachment id owned by the person. */
	coverId?: string;
}

/** The two audiences a namecard has. Friends are two saved contacts, one in each direction. */
export type NamecardAudience = "stranger" | "friend";

/** What the owner publishes: the friend tier is laid over the stranger tier, never the other way. */
export interface NamecardTiers {
	stranger: NamecardFields;
	friend: NamecardFields;
}

/**
 * `POST /v1/members/:handle/share`: send a member's card into a conversation as a card message.
 * The same send path as a forward, so the target must be a chat the caller may write to.
 */
export interface ShareMemberCardRequest {
	conversationId: string;
	clientNonce: string;
}

/** What a visitor can see on a person's or Bot's card. */
export interface MemberCard {
	kind: MemberKind;
	handle: string;
	displayName: string;
	avatarUrl: string | null;
	avatarColor?: string | null;
	bio: string | null;
	/**
	 * A Bot's owner, for whoever may see the owner's own card; null for a person, and for a Bot
	 * whose owner's card this viewer may not see.
	 */
	owner: { handle: string; displayName: string } | null;
	namecard?: NamecardFields;
}

/**
 * `GET /v1/members/:handle`. Open to anyone the card's switches allow, signed in or not; every
 * other case is one 404, so "no such handle" and "closed to you" cannot be told apart.
 * The fields after `card` exist only for a signed-in caller, who needs them to act on the card.
 */
export interface MemberProfileResponse {
	card: MemberCard;
	/** Signed-in callers only: what `POST /v1/contacts` takes. */
	memberId?: string;
	/** Signed-in callers only: how the caller already stands with this member. */
	relation?: "self" | "own_bot" | "contact" | "none";
	/** Signed-in callers only: the open private chat with this member, when there is one. */
	conversationId?: string | null;
	/** Signed-in callers only: both of you have saved each other, so a direct message is the way in. */
	friend?: boolean;
	/**
	 * A person's card only (never a Bot's): their Bots, the reception Bot first. Every one of them
	 * can be talked to directly (`POST /v1/visits` with its card reference); the reception Bot is the one
	 * the person chose for people who come with a matter.
	 */
	bots?: CardBot[];
}

/** One of a person's Bots as their card lists it: enough to show it and to open a chat with it. */
export interface CardBot {
	handle: string;
	displayName: string;
	avatarUrl: string | null;
	avatarColor?: string | null;
	/** True for the one Bot the person receives visitors with. */
	reception: boolean;
}

/**
 * Which of the account's Bots receives people who come with a matter. `custom` is false while it
 * is simply the default Bot: nothing was chosen, so a deleted choice falls back to it on its own.
 */
export interface ReceptionSetting {
	botId: string;
	custom: boolean;
}

/** `PUT /v1/me/reception`. `null` goes back to the default Bot. */
export interface UpdateReceptionRequest {
	botId: string | null;
}

/** `PATCH /v1/me`. Every field is optional; only the ones present change. */
export interface UpdateMeRequest {
	/** MM-DD without a year. Omit to preserve, send null to clear. */
	birthday?: string | null;
	displayName?: string;
	bio?: string | null;
	settings?: Partial<MemberSettings>;
}
