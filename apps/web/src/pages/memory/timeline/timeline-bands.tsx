/** Preview only: the week and month markers between days, computed from the dates alone. */
import { useTranslation } from "react-i18next";

const utc = (date: string) => {
	const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d));
};
const short = (t: Date) => `${t.getUTCMonth() + 1}.${t.getUTCDate()}`;

/** ISO week: it starts on Monday, and belongs to the year that holds its Thursday. */
export const isoWeek = (date: string) => {
	const t = utc(date);
	const monday = new Date(t);
	monday.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
	const thursday = new Date(monday);
	thursday.setUTCDate(monday.getUTCDate() + 3);
	const sunday = new Date(monday);
	sunday.setUTCDate(monday.getUTCDate() + 6);
	const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
	const week = Math.floor((thursday.getTime() - jan1) / (7 * 86_400_000)) + 1;
	return { key: `${thursday.getUTCFullYear()}-${week}`, week, range: `${short(monday)}–${short(sunday)}` };
};

/**
 * Where each week's summary is drawn: above the week's first day, whichever day of the week carries
 * the path (the server puts it on the newest one). The timeline runs oldest first here, so "above the
 * week" is the earliest day of it.
 */
function period(path: string) {
	return /^\/digests\/week\/(\d{4}-\d{2}-\d{2})--(\d{4}-\d{2}-\d{2})\.md$/u.exec(path);
}

export function summaryRange(path: string, day: string) {
	const match = period(path);
	return match?.[1] && match[2] ? `${short(utc(match[1]))}–${short(utc(match[2]))}` : isoWeek(day).range;
}

export function weekSummaries(days: { date: string; weekDigestPath?: string | null }[]): Map<string, string> {
	const out = new Map<string, string>();
	for (const day of days) {
		const path = day.weekDigestPath;
		if (!path) continue;
		const match = period(path);
		const first =
			match?.[1] && match[2]
				? days.find(({ date }) => date >= (match[1] as string) && date <= (match[2] as string))
				: days.find(({ date }) => isoWeek(date).key === isoWeek(day.date).key);
		if (first) out.set(first.date, path);
	}
	return out;
}

/** Drawn before a day: a month title when the month turns, a week band when the week turns. */
export function Band({ date, prev }: { date: string; prev?: string | undefined }) {
	const { t, i18n } = useTranslation();
	const newMonth = !prev || prev.slice(0, 7) !== date.slice(0, 7);
	const now = isoWeek(date);
	const newWeek = !prev || isoWeek(prev).key !== now.key;
	const month = new Intl.DateTimeFormat(i18n.language, { month: "long", timeZone: "UTC" }).format(utc(date));
	return (
		<>
			{newMonth ? (
				<h2 className="tl-month">
					{month}
					<span>{date.slice(0, 4)}</span>
				</h2>
			) : null}
			{newWeek ? <p className="tl-week">{t("memory.weekLabel", { week: now.week, range: now.range })}</p> : null}
		</>
	);
}
