/**
 * Unified Resource ("资料一等对象") protocol types.
 *
 * Pure TypeScript format definitions shared across server and clients:
 * no runtime code, no external imports.
 */

/** Origin storage or domain backing a resource. */
export type ResourceSourceKind =
	| "chat_attachment"
	| "device_file"
	| "workspace_file"
	| "recording"
	| "photo"
	| "memory"
	| "external";

/** Version binding for a resource reference: floating latest or immutable pinned snapshot. */
export type ResourceVersion =
	| { mode: "latest" }
	| {
			mode: "pinned";
			versionId: string;
			sha256?: string;
	  };

/** Sub-resource slice addressing pages, media time ranges, spreadsheet ranges, or text spans. */
export type ResourceSelection =
	| { kind: "page"; pages: number[] }
	| { kind: "time_range"; startMs: number; endMs: number }
	| { kind: "sheet_range"; sheet: string; range: string }
	| { kind: "text_range"; offset: number; length: number };

/** Fine-grained action permitted on a resource within a given access scope. */
export type ResourceCapability = "read" | "preview" | "copy" | "write" | "deliver" | "export";

/** Canonical pointer to a resource, optionally narrowed to a version and sub-selection. */
export interface ResourceRef {
	id: string;
	source: ResourceSourceKind;
	version: ResourceVersion;
	selection?: ResourceSelection;
	name?: string;
	mimeType?: string;
	size?: number;
	originLabel?: string;
}

/** Caller identity and granted capabilities used to authorize resource operations. */
export interface ResourceAccessScope {
	accountId: string;
	actorKind: "owner" | "bot" | "contact" | "group_member" | "visitor" | "external_bot";
	actorId: string;
	conversationId?: string;
	deviceId?: string;
	capabilities: ResourceCapability[];
}

/** Single search/discovery result pairing a resource reference with effective capabilities. */
export interface ResourceHit {
	ref: ResourceRef;
	capabilities: ResourceCapability[];
	snippet?: string;
	updatedAt?: string;
}

/** Paginated result of a resource discovery query. */
export interface ResourceFindResult {
	hits: ResourceHit[];
	nextCursor?: string;
}

/** Verification state of a resource delivery operation. */
export type ResourceDeliveryStatus = "delivered" | "pending_verification" | "failed";

/** Auditable receipt returned after delivering one or more resources to a target sink. */
export interface ResourceDeliveryReceipt {
	opId: string;
	targetKind: "chat_message" | "device_path" | "workspace" | "external_channel";
	targetId: string;
	status: ResourceDeliveryStatus;
	deliveredRefs: ResourceRef[];
	verifiedAt?: string;
	errorReason?: string;
}

/** Lifecycle coupling between an owning entity and a linked resource. */
export type ResourceRetentionPolicy = "follow_source" | "pinned_snapshot" | "independent_copy";

/** Named association binding a resource to an owning object (e.g. message, item, memory, meeting). */
export interface ResourceRelation {
	ownerKind: string;
	ownerId: string;
	slot: string;
	ref: ResourceRef;
	retention: ResourceRetentionPolicy;
}
