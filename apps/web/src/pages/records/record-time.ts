import type { PersonalRecord } from "@yonder/protocol";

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
	const entries: PersonalRecord[] = [];
	const seen = new Set<string>();
	for (const r of records) {
		if (seen.has(r.id)) continue;
		seen.add(r.id);
		if (r.pinned) pins.push(r);
		else entries.push(r);
	}
	return { pins, entries };
}

export function sourceTime(
	value: string,
	locale: string,
	t: (key: string) => string,
	mode: "full" | "card" = "full",
	now = new Date(),
) {
	const date = recordDate(value);
	const today = dateKey(date) === dateKey(now);
	if (mode === "card" && today) return wallTime(value) || t("records.today");
	const yesterday = new Date(now);
	yesterday.setDate(yesterday.getDate() - 1);
	const showYear =
		date.getFullYear() !== now.getFullYear() &&
		(mode === "full" || date > now || date < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30));
	const label = today
		? t("records.today")
		: dateKey(date) === dateKey(yesterday)
			? t("records.yesterday")
			: date.toLocaleDateString(locale, {
					month: "short",
					day: "numeric",
					...(showYear && { year: "numeric" }),
				});
	return [label, mode === "full" && wallTime(value)].filter(Boolean).join(" ");
}
