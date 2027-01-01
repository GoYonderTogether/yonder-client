import type { QuotaResponse } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isForeground } from "../../../lib/foreground.ts";
import { availablePoints, formatPoints, walletDaily } from "./quota-points.ts";

const COOLDOWN = 10 * 60_000;
const QUIET_TIME = 1_200;
const DISPLAY_TIME = 2_450;

function formatChatBalance(value: number, locale: string) {
	return value >= 1_000_000
		? value.toLocaleString(locale, { notation: "compact", maximumSignificantDigits: 3 })
		: formatPoints(value, locale);
}

type Sample = {
	personId: string;
	start: string;
	end: number;
	replenished: string | undefined;
	resets: number | undefined;
	granted: number;
	used: number;
	available: number;
	spent: number;
};

/** Only compare consecutive balances observed while the main chat is visible. */
export function useChatBalanceHint(personId: string | undefined, quota: QuotaResponse | undefined) {
	const { t, i18n } = useTranslation();
	const { storage } = useData();
	const last = useRef<Sample | undefined>(undefined);
	const [visible, setVisible] = useState(false);
	const wallet = personId ? quota?.membership?.wallet : undefined;
	const daily = wallet && walletDaily(wallet);
	const granted = quota?.pools?.main?.daily?.granted;
	const available =
		wallet && [wallet.gift, wallet.membership, wallet.purchased].every(Number.isFinite)
			? availablePoints(wallet)
			: undefined;
	const used = quota?.pools?.main?.used;
	const start = quota?.cycle?.start;
	const end = daily && quota?.cycle && Math.min(Date.parse(quota.cycle.resetsAt), Date.parse(daily.resetsAt));
	const replenished = quota?.replenishedAt;
	const resets = quota?.resetCards?.usedToday;

	useLayoutEffect(() => {
		const previous = last.current;
		const now = Date.now();
		if (
			!personId ||
			!start ||
			!end ||
			!(Date.parse(start) <= now && now < end) ||
			!granted ||
			!Number.isFinite(granted) ||
			granted <= 0 ||
			available === undefined ||
			available > Number.MAX_SAFE_INTEGER ||
			used === undefined ||
			!Number.isFinite(used) ||
			used < 0
		) {
			last.current = undefined;
			setVisible(false);
			return;
		}
		const next = { personId, start, end, replenished, resets, granted, used, available, spent: 0 };
		last.current = next;
		if (
			!previous ||
			previous.personId !== personId ||
			previous.start !== start ||
			previous.end !== end ||
			previous.replenished !== replenished ||
			previous.resets !== resets ||
			previous.granted !== granted ||
			used <= previous.used ||
			available >= previous.available
		) {
			setVisible(false);
			return;
		}

		// Keep only the display time across navigation. A cooldown never queues a later replay.
		const key = `chat-balance-shown:${personId}`;
		if (now - Number(storage.get(key)) < COOLDOWN) return;
		// Both counters are in pool units. The wallet is in points and can also drop on expiry.
		next.spent = previous.spent + used - previous.used;
		if (next.spent < granted * 0.05) return;
		const timer = window.setTimeout(() => {
			next.spent = 0;
			if (!isForeground() || Date.now() >= end) return;
			storage.set(key, String(Date.now()));
			setVisible(true);
		}, QUIET_TIME);
		return () => window.clearTimeout(timer);
	}, [personId, start, end, replenished, resets, granted, used, available, storage]);

	useEffect(() => {
		if (!visible) return;
		const timer = window.setTimeout(() => setVisible(false), DISPLAY_TIME);
		return () => window.clearTimeout(timer);
	}, [visible]);
	if (!visible || available === undefined) return;
	return t("me.quota.membership.settingsAvailable", {
		points: formatChatBalance(available, i18n.resolvedLanguage ?? i18n.language),
	});
}
