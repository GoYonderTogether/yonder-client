import type { QuotaResponse } from "@yonder/protocol";

export type Wallet = NonNullable<NonNullable<QuotaResponse["membership"]>["wallet"]>;

export function walletDaily(wallet: Wallet) {
	const daily = wallet.daily;
	return daily &&
		Number.isFinite(daily.granted) &&
		daily.granted > 0 &&
		Number.isFinite(daily.remaining) &&
		daily.remaining >= 0
		? daily
		: undefined;
}

export function validPoints(value: number | undefined) {
	return value && Number.isFinite(value) && value > 0 ? value : 0;
}

export function availablePoints(wallet: Wallet) {
	return [
		wallet.gift,
		wallet.membership,
		wallet.purchased,
		wallet.legacy,
		walletDaily(wallet)?.remaining,
	].reduce<number>((total, value) => total + validPoints(value), 0);
}

/** Display only. Keep the original precision for billing, aggregation and redemption. */
export function formatPoints(value: number, locale: string, signed = false) {
	const magnitude = Math.abs(value);
	if (magnitude > 0 && magnitude < 0.1 - Number.EPSILON) {
		const sign = value < 0 ? "-" : signed ? "+" : "";
		return `${sign}<${(0.1).toLocaleString(locale)}`;
	}
	return value.toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: signed ? "exceptZero" : "auto" });
}
