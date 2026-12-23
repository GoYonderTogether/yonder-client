import { expect, test } from "vitest";
import {
	APPLE_OPERATIONS,
	CALENDAR_WRITE_CONNECTOR,
	CALENDAR_WRITE_OPERATIONS,
	isAppleConnector,
	parseCalendarWriteCommand,
	parseCalendarWriteReceipt,
} from "../index.ts";

const event = {
	requestId: "request-1",
	calendarId: "calendar-1",
	title: "Isolated event",
	startsAt: "2026-12-23T04:00:00.000Z",
	endsAt: "2026-12-23T05:00:00.000Z",
	timeZone: "Asia/Shanghai",
};
const create = { ...event, operation: "apple_calendar_create" } as const;
const update = { ...event, operation: "apple_calendar_update", eventId: "event-1", expectedRevision: "r1" } as const;
const receipt = { ...event, kind: create.operation, eventId: update.eventId, revision: "r2" };

test("calendar writes stay outside the existing Apple connector allowlist", () => {
	expect(APPLE_OPERATIONS["apple-calendar"]).toEqual(["apple_calendar_list", "apple_calendar_read"]);
	expect(isAppleConnector(CALENDAR_WRITE_CONNECTOR)).toBe(false);
	expect(CALENDAR_WRITE_OPERATIONS).toEqual([create.operation, update.operation]);
});

test("only update binds an existing event and its revision", () => {
	for (const command of [create, update]) expect(parseCalendarWriteCommand(command)).toEqual(command);
	for (const invalid of [
		null,
		[],
		{},
		{ ...create, operation: "apple_calendar_delete" },
		{ ...create, eventId: "event-1" },
		{ ...create, attendees: [] },
		{ ...update, recurrence: null },
		{ ...update, expectedRevision: " " },
		{ ...update, eventId: 1 },
		{ ...create, operation: update.operation },
		{ ...create, title: "\n" },
		{ ...create, calendarId: "" },
		{ ...create, requestId: null },
	])
		expect(parseCalendarWriteCommand(invalid)).toBeNull();
});

test("time range uses canonical UTC instants and a named zone", () => {
	for (const patch of [
		{ startsAt: "2026-02-29T00:00:00.000Z" },
		{ startsAt: "0000-01-01T00:00:00.000Z" },
		{ startsAt: "2026-12-23T04:00:00Z" },
		{ endsAt: "2026-12-23T15:00:00.000+08:00" },
		{ endsAt: event.startsAt },
		{ startsAt: "2027-01-01T00:00:00.000Z" },
		{ timeZone: "+08:00" },
		{ timeZone: "Invalid/Place" },
	])
		expect(parseCalendarWriteCommand({ ...create, ...patch })).toBeNull();
});

test("readback matches every approved field and returns a fresh update revision", () => {
	expect(parseCalendarWriteReceipt(receipt, create)).toEqual(receipt);
	const changed = { ...receipt, kind: update.operation };
	expect(parseCalendarWriteReceipt(changed, update)).toEqual(changed);
	for (const key of Object.keys(event))
		expect(parseCalendarWriteReceipt({ ...changed, [key]: "other" }, update)).toBeNull();
	for (const patch of [
		{ kind: create.operation },
		{ eventId: "other" },
		{ revision: update.expectedRevision },
		{ revision: "" },
		{ attendees: [] },
	])
		expect(parseCalendarWriteReceipt({ ...changed, ...patch }, update)).toBeNull();
});

test("counts Unicode code points and rejects controls in commands and receipts", () => {
	const title = "🌍".repeat(512);
	const eventId = "🌍".repeat(1024);
	expect(parseCalendarWriteCommand({ ...update, title, eventId })).toEqual({ ...update, title, eventId });
	for (const patch of [
		{ title: `${title}a` },
		{ title: "a\nb" },
		{ requestId: "r\u0000" },
		{ eventId: `${eventId}x` },
		{ expectedRevision: "x".repeat(1025) },
		{ calendarId: "x".repeat(1025) },
		{ timeZone: "a".repeat(129) },
	])
		expect(parseCalendarWriteCommand({ ...update, ...patch })).toBeNull();
	expect(parseCalendarWriteReceipt({ ...receipt, revision: "a\u0085b" }, create)).toBeNull();
	expect(parseCalendarWriteReceipt({ ...receipt, eventId: `${eventId}x` }, create)).toBeNull();
});
