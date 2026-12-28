import type { PersonalRecord } from "@yonder/protocol";
import type { TFunction } from "i18next";

export function recordDate(value: string) {
	return new Date(value.length === 10 ? `${value}T12:00:00` : value);
}
const pad = (number: number) => String(number).padStart(2, "0");
export function dateKey(date: Date) {
	return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
}
export function wallTime(value: string) {
	if (value.length === 10) return "";
	const d = recordDate(value);
	return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function durationLabel(ms: number | undefined) {
	if (!ms) return "";
	const secs = Math.max(1, Math.floor(ms / 1000));
	const hours = secs >= 3600 ? `${Math.floor(secs / 3600)}:` : "";
	return `${hours}${pad(Math.floor(secs / 60) % 60)}:${pad(secs % 60)}`;
}
export function groupRecords(records: PersonalRecord[]) {
	const pins: PersonalRecord[] = [];
	const days = new Map<string, { key: string; date: Date; entries: PersonalRecord[] }>();
	const seen = new Set<string>();
	for (const r of records) {
		if (seen.has(r.id)) continue;
		seen.add(r.id);
		if (r.pinned) {
			pins.push(r);
			continue;
		}
		const date = recordDate(r.savedAt ?? r.at);
		const key = dateKey(date);
		const day = days.get(key) ?? { key, date, entries: [] };
		day.entries.push(r);
		days.set(key, day);
	}
	return { pins, days: [...days.values()] };
}

export function sourceTime(
	value: string,
	locale: string,
	t: (key: string) => string,
	includeTime = true,
	now = new Date(),
) {
	const date = recordDate(value);
	const yesterday = new Date(now);
	yesterday.setDate(yesterday.getDate() - 1);
	const label =
		dateKey(date) === dateKey(now)
			? t("records.today")
			: dateKey(date) === dateKey(yesterday)
				? t("records.yesterday")
				: date.toLocaleDateString(locale, {
						month: "short",
						day: "numeric",
						...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }),
					});
	return [label, includeTime && wallTime(value)].filter(Boolean).join(" ");
}

export function scheduleLabel(schedule: PersonalRecord["schedule"], t: TFunction) {
	if (!schedule) return "";
	const days = schedule.weekdays?.map((day) => t(`tasks.weekday${day}`)).join(t("records.separator"));
	const frequency =
		schedule.kind === "daily" ? t("tasks.kindDaily") : days ? t("records.weekly", { days }) : t("tasks.kindWeekly");
	const at = schedule.atTime?.replace(/^(\d\d:\d\d):00$/, "$1");
	return [frequency, at].filter(Boolean).join(" ");
}
