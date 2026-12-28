import { ApiError } from "@yonder/api-client";
import { Button, TextField } from "@yonder/ui-components";
import { useBillingActions, useMe, usePointsCheckout } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { openCommerceUrl, supportsCommerce, trustedCommerceUrl } from "../../../lib/commerce-url.ts";
import { internalBuild } from "../../../lib/config.ts";

type Tier = "plus" | "pro" | "max";
type Selection = { plan: Tier } | { yuan: number };
type Attempt = {
	selection: Selection;
	requestKey: string;
	amountMinor: number;
	points: number;
	dailyPoints?: number | undefined;
	id?: string;
	expiresAt: number;
};
type Phase =
	| "pending"
	| "confirming"
	| "credited"
	| "expired"
	| "failed"
	| "checkFailed"
	| "openFailed"
	| "retryOrder"
	| "conflict";
export function canPay() {
	return !internalBuild() && supportsCommerce();
}

// The signed gateway URL stays in memory. Only the account's retry key and the
// confirmed terms survive navigation, so a lost response can replay the same order.
const memory = new Map<string, Attempt>();
function save(key: string, value?: Attempt) {
	if (value) memory.set(key, value);
	else memory.delete(key);
	try {
		if (value) localStorage.setItem(key, JSON.stringify(value));
		else localStorage.removeItem(key);
	} catch {}
}
function load(key: string): Attempt | undefined {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return;
		const a: Attempt = JSON.parse(raw);
		if (
			!a?.selection ||
			typeof a.requestKey !== "string" ||
			!Number.isSafeInteger(a.amountMinor) ||
			!Number.isFinite(a.expiresAt)
		)
			return;
		if ((!a.id && a.expiresAt < Date.now()) || a.expiresAt + 86400000 < Date.now()) {
			save(key);
			return;
		}
		return a;
	} catch {
		return memory.get(key);
	}
}

export function PaymentReminder() {
	return canPay() ? <LiveCheckout plan={undefined} reminder /> : null;
}
export function LiveCheckout({ plan, reminder = false }: { plan: Tier | undefined; reminder?: boolean }) {
	const id = useMe().data?.member.id;
	if (!id) return null;
	return <PointPayment key={id} storageKey={`yonder.point-order.${id}`} plan={plan} reminder={reminder} />;
}

export function PointPayment({
	storageKey,
	plan,
	reminder,
}: {
	storageKey: string;
	plan: Tier | undefined;
	reminder: boolean;
}) {
	const { t, i18n } = useTranslation();
	const { quote, order } = usePointsCheckout();
	const { read, refreshQuota } = useBillingActions();
	const [amount, setAmount] = useState("");
	const [attempt, setAttempt] = useState(() => load(storageKey));
	const [phase, setPhase] = useState<Phase>();
	const [retry, checkAgain] = useState(0);
	const [link, setLink] = useState("");
	const paymentId = attempt?.id;
	const price = (minor: number) =>
		new Intl.NumberFormat(i18n.resolvedLanguage, { style: "currency", currency: "CNY" }).format(minor / 100);
	useEffect(() => {
		if (!paymentId) return;
		if (retry > 0) setPhase("confirming");
		let stopped = false,
			running = false;
		let timer: ReturnType<typeof setTimeout>;
		const controller = new AbortController();
		async function poll() {
			if (stopped || running || !paymentId) return;
			clearTimeout(timer);
			running = true;
			try {
				const receipt = await read(paymentId, controller.signal);
				if (stopped) return;
				if (receipt.id !== paymentId) throw Error("Unexpected payment receipt");
				if (
					(receipt.status === "paid" && receipt.fulfilled === true) ||
					receipt.status === "failed" ||
					receipt.status === "expired"
				) {
					stopped = true;
					if (load(storageKey)?.id === receipt.id) save(storageKey);
					setPhase(receipt.status === "paid" ? "credited" : receipt.status);
					if (receipt.status === "paid") void refreshQuota();
					return;
				}
				const confirming = receipt.status === "paid" || Date.parse(receipt.expiresAt) <= Date.now();
				setPhase((previous) => (confirming ? "confirming" : previous === "openFailed" ? "openFailed" : "pending"));
				timer = setTimeout(poll, confirming ? 5000 : 3000);
			} catch {
				if (!stopped) setPhase("checkFailed");
			} finally {
				running = false;
			}
		}
		const focus = () => {
			if (!document.hidden) void poll();
		};
		window.addEventListener("focus", focus);
		document.addEventListener("visibilitychange", focus);
		void poll();
		return () => {
			stopped = true;
			controller.abort();
			clearTimeout(timer);
			window.removeEventListener("focus", focus);
			document.removeEventListener("visibilitychange", focus);
		};
	}, [paymentId, read, refreshQuota, retry, storageKey]);

	const busy = order.isPending || quote.isPending;
	async function open(url: string) {
		try {
			await openCommerceUrl(url, "alipay");
		} catch {
			setPhase("openFailed");
		}
	}
	async function create(a: Attempt) {
		if (busy) return;
		const prior = load(storageKey);
		if (prior && prior.requestKey !== a.requestKey) {
			setAttempt(prior);
			return;
		}
		setPhase("pending");
		save(storageKey, a);
		setAttempt(a);
		try {
			const result = await order.mutateAsync({ ...a.selection, amountMinor: a.amountMinor, requestKey: a.requestKey });
			if (
				!result.id ||
				result.status !== "pending" ||
				result.amountMinor !== a.amountMinor ||
				result.currency !== "CNY" ||
				result.points !== a.points ||
				result.dailyPoints !== a.dailyPoints ||
				(a.id && result.id !== a.id) ||
				result.action?.type !== "redirect"
			)
				throw Error("Payment changed");
			const url = trustedCommerceUrl("alipay", result.action.url);
			const expiresAt = Date.parse(result.expiresAt);
			if (!url || !Number.isFinite(expiresAt)) throw Error("Unexpected payment action");
			if (load(storageKey)?.requestKey !== a.requestKey) return;
			const next = { ...a, id: result.id, expiresAt };
			save(storageKey, next);
			setAttempt(next);
			setLink(url);
		} catch (error) {
			if (error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status) && !a.id) {
				save(storageKey);
				setPhase("conflict");
			} else setPhase("retryOrder");
		}
	}
	if (attempt) {
		const done = phase === "credited" || phase === "expired" || phase === "failed" || phase === "conflict";
		const label =
			"plan" in attempt.selection ? t(`me.quota.membership.${attempt.selection.plan}`) : t("me.quota.membership.topup");
		const retryCheck = phase === "checkFailed";
		return (
			<div className="flex flex-col gap-[var(--spacing-3)] text-body">
				<strong>
					{label} · {price(attempt.amountMinor)}
				</strong>
				<p role="status">
					{phase === "credited"
						? t("me.quota.membership.credited")
						: phase === "conflict"
							? t("me.quota.membership.tierConflict")
							: phase === "retryOrder" || (!paymentId && !busy)
								? t("commerce.billing.createFailed")
								: t(`commerce.billing.${busy ? "creating" : (phase ?? "pending")}`)}
				</p>
				{done ? (
					<Button
						onClick={() => {
							setAttempt(undefined);
							setPhase(undefined);
							setLink("");
							quote.reset();
							order.reset();
						}}
					>
						{t("app.close")}
					</Button>
				) : retryCheck ? (
					<Button onClick={() => checkAgain((n) => n + 1)}>{t("commerce.checkAgain")}</Button>
				) : (
					phase !== "confirming" &&
					!busy && (
						<Button
							variant="primary"
							pill
							onClick={() => {
								if (paymentId && Date.now() >= attempt.expiresAt) {
									checkAgain((n) => n + 1);
									return;
								}
								if (link) void open(link);
								else void create(attempt);
							}}
						>
							{link ? t("commerce.billing.openAlipay") : t("me.quota.membership.continuePayment")}
						</Button>
					)
				)}
			</div>
		);
	}
	if (reminder) return null;
	const selection: Selection = plan ? { plan } : { yuan: Number(amount) };
	const valid = !!plan || /^[1-9]\d{0,3}$/.test(amount);
	const result = quote.data;
	const minor = result?.amountMinor;
	const verified =
		result?.provider === "alipay" &&
		result.currency === "CNY" &&
		minor !== undefined &&
		Number.isSafeInteger(minor) &&
		minor > 0 &&
		(plan ? !!result.dailyPoints : minor === Number(amount) * 100);
	return (
		<>
			{!plan && (
				<TextField
					label={t("me.quota.membership.yuan")}
					inputMode="numeric"
					autoComplete="off"
					placeholder={t("me.quota.membership.whole")}
					value={amount}
					disabled={busy}
					error={amount && !valid ? t("me.quota.membership.whole") : undefined}
					onChange={(e) => {
						setAmount(e.target.value);
						quote.reset();
					}}
				/>
			)}
			{verified && (
				<p role="status" className="text-body">
					{plan
						? t("me.quota.membership.extraPoints", { points: result.points.toLocaleString(i18n.resolvedLanguage) })
						: t("me.quota.membership.points", { points: result.points.toLocaleString(i18n.resolvedLanguage) })}
				</p>
			)}
			{(quote.isError || (result && !verified)) && <p role="alert">{t("me.quota.membership.failed")}</p>}
			<Button
				variant="primary"
				pill
				disabled={!valid || busy}
				onClick={() => {
					if (!verified) {
						quote.mutate(selection);
						return;
					}
					void create({
						selection,
						requestKey: crypto.randomUUID(),
						amountMinor: minor,
						points: result.points,
						dailyPoints: result.dailyPoints,
						expiresAt: Date.now() + 900000,
					});
				}}
			>
				{busy
					? t("app.loading")
					: verified
						? t("me.quota.membership.pay", { price: price(minor) })
						: t("me.quota.membership.quote")}
			</Button>
			<p className="text-caption text-[var(--color-text-secondary)]">
				{plan ? t("me.quota.membership.noAutoRenew") : t("me.quota.membership.topupTerms")}
			</p>
		</>
	);
}
