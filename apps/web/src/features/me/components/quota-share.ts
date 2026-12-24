import type { QuotaResponse, RateCardEntry } from "@yonder/protocol";
import type { TFunction } from "i18next";

/** Never round a small charge down to zero or an almost full pool up to 100%. */
export function share(value: number, granted: number | undefined, locale: string, digits = 0): string {
	if (!granted || granted <= 0 || !Number.isFinite(granted) || !Number.isFinite(value)) return "—";
	const n = value / granted;
	const fmt = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: digits });
	const min = 10 ** (-digits - 2);
	if (n > 0 && n < min) return `<${fmt.format(min)}`;
	if (n < 1 && n > 1 - min) return `>${fmt.format(1 - min)}`;
	return fmt.format(n);
}

export function extraMultiple(extra: number, granted: number, locale: string): string {
	if (!Number.isFinite(extra) || extra < 0 || !Number.isFinite(granted) || granted <= 0) return "—";
	const ratio = extra / granted;
	const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
	return ratio > 0 && ratio < 0.1 ? `<${fmt.format(0.1)}` : fmt.format(ratio);
}

export function cycleTime(value: string, locale: string) {
	const date = new Date(value);
	if (!Number.isFinite(date.valueOf())) return "—";
	const formatted = new Intl.DateTimeFormat(locale, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZone: "Asia/Shanghai",
	}).format(date);
	return locale.startsWith("zh") ? `${formatted}（北京时间）` : `${formatted} (Beijing time)`;
}

export function resetLabel(quota: QuotaResponse, locale: string, t: TFunction): string {
	const date = new Date(quota.cycle.resetsAt);
	if (quota.pools.main.daily && Number.isFinite(date.valueOf())) {
		const time = new Intl.DateTimeFormat(locale, {
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			timeZone: "Asia/Shanghai",
		}).format(date);
		return t("me.quota.dailyReset", { time });
	}
	return t("me.quota.resetsAt", { date: cycleTime(quota.cycle.resetsAt, locale) });
}

export function chargeShare(
	quota: QuotaResponse | undefined,
	charge: {
		cost: number;
		at: string;
		pool: keyof QuotaResponse["pools"];
		overflowRate: number | null;
		usageKnown: boolean;
		overflow?: boolean;
	},
	locale: string,
) {
	if (!quota || charge.overflow || charge.overflowRate != null || (!charge.usageKnown && !charge.cost)) return "—";
	const at = Date.parse(charge.at);
	if (!(at >= Date.parse(quota.cycle.start) && at < Date.parse(quota.cycle.resetsAt))) return "—";
	return share(charge.cost, quota.pools[charge.pool]?.daily?.granted ?? quota.pools[charge.pool]?.granted, locale);
}

export function exampleShare(item: RateCardEntry, grant: number | undefined, locale: string) {
	return share(item.input * 1000 + item.output * 500, grant, locale, 4);
}
