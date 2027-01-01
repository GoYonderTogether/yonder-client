/**
 * Browser control on `computer-control` with `browser`: the operation names, the command arguments
 * and the results, in their own module because they are a self-contained protocol family (like the
 * terminal's) and `connectors.ts` is already near its length limit. Version 10 only
 * (`BROWSER_TOOLS_VERSION`, specs/connectors/browser.md §4).
 */

export const BROWSER_ADDITIONAL_OPERATIONS = ["browser_assist", "browser_tabs", "browser_wait"] as const;
export type BrowserAdditionalOperation = (typeof BROWSER_ADDITIONAL_OPERATIONS)[number];
export const BROWSER_FEATURES = ["history", "target_actions", "element_read", "provider_selection"] as const;
export type BrowserFeature = (typeof BROWSER_FEATURES)[number];
export const BROWSER_PROVIDERS = ["builtin", "browserskill_chrome", "browserskill_edge"] as const;
export type BrowserProvider = (typeof BROWSER_PROVIDERS)[number];
export const BROWSER_PROVIDER_STATUSES = [
	"ready",
	"not_installed",
	"not_connected",
	"needs_selection",
	"incompatible",
] as const;
export const BROWSER_DIRECTIONS = ["back", "forward", "reload"] as const;
export type BrowserDirection = (typeof BROWSER_DIRECTIONS)[number];
export const BROWSER_TARGET_ACTIONS = ["focus", "blur", "scroll_to"] as const;
type BrowserTargetAction = (typeof BROWSER_TARGET_ACTIONS)[number];

export interface ConnectorBrowserCapabilities {
	browserOperations?: readonly BrowserAdditionalOperation[];
	browserFeatures?: readonly BrowserFeature[];
}

export function browserCommandFeature(
	operation: string,
	args: { direction?: BrowserDirection; action?: string; ref?: string; provider?: BrowserProvider } | undefined,
): BrowserFeature | undefined {
	if (operation === "browser_session" && args?.provider !== undefined) return "provider_selection";
	if (operation === "browser_navigate" && args?.direction !== undefined) return "history";
	if (operation === "browser_observe" && args?.ref !== undefined) return "element_read";
	if (operation === "browser_act" && BROWSER_TARGET_ACTIONS.some((action) => args?.action === action))
		return "target_actions";
}

export type BrowserConnectorOperation =
	| "browser_status"
	| "browser_session"
	| "browser_navigate"
	| "browser_observe"
	| "browser_act"
	| BrowserAdditionalOperation;

/** What `browser_session` does to the Agent Window sessions: open one, close one, or list them. */
export type BrowserSessionAction = "start" | "stop" | "list";
/** What `browser_act` does to one element, or to the page itself. */
export type BrowserActAction =
	| "click"
	| "fill"
	| "press"
	| "select"
	| "hover"
	| "scroll"
	| "screenshot"
	| BrowserTargetAction;
export type BrowserTabAction = "list" | "create" | "close" | "select";

export interface BrowserCommandArgs {
	sessionId?: string;
	/** Only on session start. The device must use this provider or report why it cannot. */
	provider?: BrowserProvider;
	/** On external provider start, require the same selection reported by browser_status. */
	selectionToken?: string;
	reason?: string;
	tabId?: number;
	url?: string;
	direction?: BrowserDirection;
	waitUntil?: "load" | "domcontentloaded";
	mode?: "text" | "snapshot";
	ref?: string;
	value?: string;
	key?: string;
	deltaY?: number;
	fullPage?: boolean;
}

/** A browser available through this device, including the desktop client's built-in browser. */
export interface BrowserSummary {
	name: string;
	version: string;
	extensions: number;
}

export interface BrowserProviderSummary {
	id: BrowserProvider;
	status: (typeof BROWSER_PROVIDER_STATUSES)[number];
	operations: BrowserConnectorOperation[];
	sessionMode?: "private" | "signed_in";
	/** Opaque 32-character lowercase hex identifier for the selected profile and mode, even when offline. */
	selectionToken?: string;
}

/** One Agent Window session a `browser_session` call reports: the page it shows. */
export interface BrowserSessionSummary {
	id: string;
	url: string;
	title: string;
	provider?: BrowserProvider;
}

/** One ref-addressable element a `browser_observe` snapshot returns. */
export interface BrowserElement {
	ref: string;
	role: string;
	name: string;
	value?: string;
	/** Optional public thumbnail of this link, for short-lived device transfer only. */
	cover?: string;
}

/** A screenshot the device encodes to PNG and returns inline, base64, not as a stored attachment. */
export interface BrowserScreenshot {
	/** Base64 of the PNG bytes, no `data:` prefix. */
	base64: string;
	mimeType: "image/png";
	/** Pixels, from the PNG header. */
	width: number;
	height: number;
}

export type BrowserConnectorResult =
	| {
			kind: "browser_status";
			/** Whether the device has browser control available. */
			installed: boolean;
			/** Whether the browser runner on the device is running. */
			daemonRunning: boolean;
			/** Whether the browser runner has a browser it can use. */
			connected: boolean;
			browsers: BrowserSummary[];
			providers?: BrowserProviderSummary[];
			preferredProvider?: BrowserProvider;
			/** The device's own next step for the owner, told in one line. */
			hint: string;
	  }
	| {
			kind: "browser_session";
			sessions: BrowserSessionSummary[];
			/** Present when a `start` or `stop` named one session. */
			sessionId?: string;
			provider?: BrowserProvider;
	  }
	| { kind: "browser_navigate"; url: string; title: string }
	| {
			kind: "browser_observe";
			text: string;
			/** `snapshot` only: the elements `browser_act` addresses by ref. */
			elements?: BrowserElement[];
			truncated: boolean;
	  }
	| {
			kind: "browser_act";
			ok: boolean;
			/** `screenshot` only: the encoded PNG, inline so one command receipt stays one body. */
			image?: BrowserScreenshot;
	  }
	| { kind: "browser_assist"; sessionId: string; status: "returned"; note?: string }
	| { kind: "browser_assist"; sessionId: string; status: "declined" | "timed_out"; note?: never }
	| {
			kind: "browser_tabs";
			tabs: { id: number; url: string; title: string; active: boolean }[];
			tabId?: number;
	  }
	| { kind: "browser_wait"; matched: boolean };

/** The browser-control failure codes, mixed into `ConnectorExecutionError` (specs/connectors/browser.md §5). */
export type BrowserExecutionError =
	| "invalid_arguments"
	| "browser_not_installed"
	| "browser_disconnected"
	| "browser_session_not_found";
