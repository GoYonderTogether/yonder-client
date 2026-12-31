/** Display only. Keep the original precision for billing, aggregation and redemption. */
export function formatPoints(value: number, locale: string, signed = false) {
	const magnitude = Math.abs(value);
	if (magnitude > 0 && magnitude < 0.1 - Number.EPSILON) {
		const sign = value < 0 ? "-" : signed ? "+" : "";
		return `${sign}<${(0.1).toLocaleString(locale)}`;
	}
	return value.toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: signed ? "exceptZero" : "auto" });
}
