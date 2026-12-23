// Separate from APPLE_OPERATIONS. Parsing never establishes permission to write.
export const CALENDAR_WRITE_CONNECTOR = "apple-calendar-write";
export const CALENDAR_WRITE_OPERATIONS = ["apple_calendar_create", "apple_calendar_update"] as const;

const eventFields = ["requestId", "calendarId", "title", "startsAt", "endsAt", "timeZone"] as const;
type EventFields = Record<(typeof eventFields)[number], string>;

export type CalendarWriteCommand = EventFields &
	(
		| { operation: "apple_calendar_create" }
		| { operation: "apple_calendar_update"; eventId: string; expectedRevision: string }
	);

export type CalendarWriteReceipt = EventFields & {
	kind: CalendarWriteCommand["operation"];
	eventId: string;
	revision: string;
};

function validText(key: string, value: unknown): value is string {
	const limit = key === "title" ? 512 : key === "timeZone" ? 128 : 1024;
	return (
		typeof value === "string" &&
		value.length <= limit * 2 &&
		value.trim().length > 0 &&
		!/[\p{Cc}\p{Cs}]/u.test(value) &&
		Array.from(value).length <= limit
	);
}

function exactStrings<K extends string>(value: unknown, keys: readonly K[]): value is Record<K, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return false;
	if (Reflect.ownKeys(value).length !== keys.length) return false;
	return keys.every((key) => {
		const field = Object.getOwnPropertyDescriptor(value, key);
		return field?.enumerable && validText(key, field.value);
	});
}

function isInstant(value: string): boolean {
	if (!/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
	const date = new Date(value);
	return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function isNamedZone(timeZone: string): boolean {
	if (!/^[A-Za-z]/.test(timeZone)) return false;
	try {
		new Intl.DateTimeFormat("en", { timeZone });
		return true;
	} catch {
		return false;
	}
}

function validEvent(value: EventFields): boolean {
	return (
		isInstant(value.startsAt) && isInstant(value.endsAt) && value.startsAt < value.endsAt && isNamedZone(value.timeZone)
	);
}

export function parseCalendarWriteCommand(value: unknown): CalendarWriteCommand | null {
	const fields = ["operation", ...eventFields] as const;
	if (exactStrings(value, fields) && value.operation === "apple_calendar_create" && validEvent(value)) {
		return { ...value, operation: value.operation };
	}
	if (
		exactStrings(value, [...fields, "eventId", "expectedRevision"]) &&
		value.operation === "apple_calendar_update" &&
		validEvent(value)
	) {
		return { ...value, operation: value.operation };
	}
	return null;
}

export function parseCalendarWriteReceipt(value: unknown, command: CalendarWriteCommand): CalendarWriteReceipt | null {
	if (!exactStrings(value, [...eventFields, "kind", "eventId", "revision"])) return null;
	if (value.kind !== command.operation || !eventFields.every((key) => value[key] === command[key])) return null;
	if (
		command.operation === "apple_calendar_update" &&
		(value.eventId !== command.eventId || value.revision === command.expectedRevision)
	)
		return null;
	return { ...value, kind: command.operation };
}
