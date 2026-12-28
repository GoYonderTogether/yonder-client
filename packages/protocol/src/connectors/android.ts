export const ANDROID_OPERATIONS = {
	"android-clock": ["android_clock_next", "android_clock_alarm", "android_clock_timer"],
	"android-usage": ["android_usage_list"],
	"android-calendar": [
		"android_calendar_list",
		"android_calendar_accounts",
		"android_calendar_create",
		"android_calendar_update",
	],
	"android-contacts": [
		"android_contacts_list",
		"android_contacts_numbers",
		"android_contacts_create",
		"android_contacts_update",
	],
	"android-files": [
		"android_files_list",
		"android_files_read",
		"android_files_create",
		"android_files_update",
		"android_files_delete",
	],
	"android-location": ["android_location_current"],
	"android-notifications": ["android_notifications_list"],
	"android-photos": ["android_photos_list", "android_photos_read"],
	"android-sms": ["android_sms_list"],
} as const;

export type AndroidConnectorId = keyof typeof ANDROID_OPERATIONS;
export type AndroidConnectorOperation = (typeof ANDROID_OPERATIONS)[AndroidConnectorId][number];
export type AndroidResourceRecord = Record<string, string | number | boolean | null>;

export interface AndroidConnectorResult {
	photoOffset?: number;
	limited?: boolean;
	kind: AndroidConnectorOperation;
	items: AndroidResourceRecord[];
	more: boolean;
}

export function isAndroidConnector(id: string): id is AndroidConnectorId {
	return Object.hasOwn(ANDROID_OPERATIONS, id);
}

export function androidOperationAllowed(
	id: AndroidConnectorId,
	operation: string,
): operation is AndroidConnectorOperation {
	return (ANDROID_OPERATIONS[id] as readonly string[]).includes(operation);
}
