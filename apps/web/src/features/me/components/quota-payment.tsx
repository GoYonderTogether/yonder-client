import { ApiError } from "@yonder/api-client";
import type { BillingProvider } from "@yonder/protocol";
import { BrandedQrCode, Button } from "@yonder/ui-components";
import { useBillingActions, useMe, usePointsCheckout } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, CircleAlert, Clock3, LoaderCircle } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { supportsCommerce } from "../../../lib/commerce-url.ts";
import { internalBuild } from "../../../lib/config.ts";
import { launchPayment, paymentAction, paymentRequest, pointProviders } from "../../../lib/payment-providers.ts";
import { AlipayIcon } from "../../shared/alipay-icon.tsx";
import { PaymentForm, type PlanPayment } from "./quota-payment-form.tsx";
import { formatPoints } from "./quota-points.ts";
import "./quota-payment.css";

type Tier = "plus" | "pro" | "max";
type Selection = { plan: Tier } | { yuan: number };
type Attempt = {
	provider?: BillingProvider;
	wechatApp?: true;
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
	| "settling"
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
	memory.delete(key);
	try {
		if (value) localStorage.setItem(key, JSON.stringify(value));
		else localStorage.removeItem(key);
	} catch {
		if (value) memory.set(key, value);
	}
}
function load(key: string, persistedOnly = false): Attempt | undefined {
	if (memory.has(key)) return persistedOnly ? undefined : memory.get(key);
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return;
		const a: Attempt = JSON.parse(raw);
		if (
			!a?.selection ||
			(a.wechatApp !== undefined
				? a.wechatApp !== true || a.provider !== "wechat"
				: a.provider !== undefined && !pointProviders([a.provider]).length) ||
			typeof a.selection !== "object" ||
			!("plan" in a.selection
				? ["plus", "pro", "max"].includes(a.selection.plan)
				: Number.isInteger(a.selection.yuan) && a.selection.yuan > 0 && a.selection.yuan <= 9999) ||
			!Number.isSafeInteger(a.points) ||
			a.points <= 0 ||
			a.amountMinor <= 0 ||
			("yuan" in a.selection && a.selection.yuan * 100 !== a.amountMinor) ||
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
		return;
	}
}

type CheckoutProps = PlanPayment & {
	appId?: string | undefined;
	plan: Tier | undefined;
	reminder?: boolean;
	onResume?: (() => void) | undefined;
	onDone?: (() => void) | undefined;
	onOrderChange?: ((active: boolean) => void) | undefined;
	terms?: string | undefined;
};

export function PaymentReminder({ onResume, appId }: Pick<CheckoutProps, "onResume" | "appId">) {
	return appId || canPay() ? <LiveCheckout appId={appId} plan={undefined} reminder onResume={onResume} /> : null;
}

export function LiveCheckout(props: CheckoutProps) {
	const id = useMe().data?.member.id;
	if (!id) return null;
	return <PointPayment key={id} storageKey={`yonder.point-order.${id}`} {...props} />;
}

type PaymentProps = CheckoutProps & { storageKey: string };
type Mutations = ReturnType<typeof usePointsCheckout>;
export type PaymentServices = Pick<ReturnType<typeof useBillingActions>, "read" | "refreshQuota"> & {
	quote: Pick<Mutations["quote"], "mutateAsync">;
	order: Pick<Mutations["order"], "mutateAsync" | "isPending"> & { reset?: () => void };
};

export function PointPayment(props: PaymentProps) {
	const { order, quote } = usePointsCheckout();
	const { read, refreshQuota } = useBillingActions();
	return <PaymentCheckout {...props} services={{ order, quote, read, refreshQuota }} />;
}

export function PaymentCheckout({
	services: { order, quote, read, refreshQuota },
	storageKey,
	appId,
	plan,
	reminder,
	onResume,
	onDone,
	onOrderChange,
	terms,
	...planPayment
}: PaymentProps & { services: PaymentServices }) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const [expanded, setExpanded] = useState(false);
	const [initialAmount, setInitialAmount] = useState<string>();
	const [attempt, setAttempt] = useState(() => load(storageKey));
	const [phase, setPhase] = useState<Phase>();
	const [retry, checkAgain] = useState(0);
	const [action, setAction] = useState<ReturnType<typeof paymentAction>>();
	const paymentId = attempt?.id;
	const creating = useRef(false);
	const mounted = useRef(false);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const price = (minor: number) =>
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: "CNY",
			minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
		}).format(minor / 100);
	const points = (value: number) => t("me.quota.membership.points", { points: formatPoints(value, locale) });
	const active = !!attempt;
	const doneHandler = useEffectEvent(() => onDone?.());
	useEffect(() => {
		if (phase !== "credited") return;
		const timer = setTimeout(() => {
			setAttempt(undefined);
			setPhase(undefined);
			setAction(undefined);
			setExpanded(false);
			doneHandler();
		}, 1200);
		return () => clearTimeout(timer);
	}, [phase]);
	useEffect(() => {
		onOrderChange?.(active);
	}, [active, onOrderChange]);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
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
				const paid = receipt.status === "paid";
				const confirming = paid || Date.parse(receipt.expiresAt) <= Date.now();
				setPhase((previous) =>
					paid ? "settling" : confirming ? "confirming" : previous === "openFailed" ? "openFailed" : "pending",
				);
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

	async function open(payment: NonNullable<typeof action>, id: string) {
		try {
			await launchPayment(payment, load(storageKey, true)?.id === id);
			setPhase((previous) => (previous === "openFailed" ? "pending" : previous));
		} catch {
			setPhase((previous) => (previous === "pending" ? "openFailed" : previous));
		}
	}
	async function create(a: Attempt) {
		if (creating.current) return;
		setExpanded(true);
		const prior = load(storageKey);
		if (prior && prior.requestKey !== a.requestKey) {
			setAttempt(prior);
			return;
		}
		creating.current = true;
		setPhase("pending");
		save(storageKey, a);
		setAttempt(a);
		try {
			const result = await order.mutateAsync({
				...a.selection,
				amountMinor: a.amountMinor,
				requestKey: a.requestKey,
				...paymentRequest(a, appId),
			});
			if (
				!result.id ||
				result.status !== "pending" ||
				result.amountMinor !== a.amountMinor ||
				result.currency !== "CNY" ||
				result.points !== a.points ||
				result.dailyPoints !== a.dailyPoints ||
				(a.id && result.id !== a.id)
			)
				throw Error("Payment changed");
			const validated = paymentAction(a, result, appId);
			const expiresAt = Date.parse(result.expiresAt);
			if (!validated || !Number.isFinite(expiresAt)) throw Error("Unexpected payment action");
			if (load(storageKey)?.requestKey !== a.requestKey) return;
			const next = { ...a, id: result.id, expiresAt };
			save(storageKey, next);
			setAttempt(next);
			setAction(validated);
			if (validated.type !== "qr" && expiresAt > Date.now() && mounted.current) await open(validated, result.id);
		} catch (error) {
			if (load(storageKey)?.requestKey !== a.requestKey) return;
			if (error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status) && !a.id) {
				save(storageKey);
				setPhase("conflict");
			} else setPhase("retryOrder");
		} finally {
			creating.current = false;
		}
	}
	if (!attempt) {
		if (reminder) return null;
		return (
			<PaymentForm
				appId={appId}
				key={plan ?? "topup"}
				plan={plan}
				terms={terms}
				price={price}
				quote={quote.mutateAsync}
				initialAmount={initialAmount}
				{...planPayment}
				onPay={({ providers: _, ...offer }, provider) => {
					void create({
						...offer,
						provider,
						...(appId && provider === "wechat" ? { wechatApp: true } : {}),
						requestKey: crypto.randomUUID(),
						expiresAt: Date.now() + 900000,
					});
				}}
			/>
		);
	}
	const done = phase === "credited" || phase === "expired" || phase === "failed" || phase === "conflict";
	const item =
		"plan" in attempt.selection
			? t("me.quota.membership.paymentTerm", { plan: t(`me.quota.membership.${attempt.selection.plan}`) })
			: points(attempt.points);
	const summary = `${item} · ${price(attempt.amountMinor)}`;
	const status = order.isPending
		? t("commerce.billing.creating")
		: phase === "credited"
			? t("me.quota.membership.credited")
			: phase === "conflict"
				? t("me.quota.membership.changed")
				: phase === "retryOrder" || !paymentId
					? t("me.quota.membership.verifyOrder")
					: phase === "settling"
						? t("me.quota.membership.settling")
						: phase === "pending"
							? t("me.quota.membership.awaitingPayment")
							: t(
									attempt.wechatApp && phase === "openFailed"
										? "commerce.billing.wechatOpenFailed"
										: `commerce.billing.${phase ?? "confirming"}`,
								);
	function retrySelection() {
		if (attempt && "yuan" in attempt.selection) setInitialAmount(String(attempt.selection.yuan));
		if (planPayment.planAction) planPayment.onRetryQuote?.();
		setExpanded(false);
		setAttempt(undefined);
		setPhase(undefined);
		setAction(undefined);
		order.reset?.();
	}
	if ((reminder && onResume) || (planPayment.planAction && !expanded)) {
		return (
			<div className="point-payment-reminder text-body">
				<div>
					<strong role="status">{status}</strong>
					<p className="text-caption">{summary}</p>
				</div>
				{phase !== "credited" && (
					<Button size="sm" pill onClick={done ? retrySelection : (onResume ?? (() => setExpanded(true)))}>
						{done ? t("me.quota.membership.paymentDone") : t("me.quota.membership.viewOrder")}
					</Button>
				)}
			</div>
		);
	}
	const wechat = attempt.provider === "wechat";
	const canContinue = phase === "pending" || phase === "openFailed" || phase === "retryOrder" || !paymentId;
	const StatusIcon =
		phase === "credited"
			? Check
			: done || phase === "checkFailed" || phase === "openFailed" || phase === "retryOrder"
				? CircleAlert
				: phase === "settling"
					? Clock3
					: LoaderCircle;
	const content = (
		<div className="point-payment text-body" data-phase={phase}>
			<div className="point-payment-status" role="status">
				<StatusIcon
					size={ICON_SIZE.lg}
					strokeWidth={ICON_STROKE.normal}
					aria-hidden
					className={StatusIcon === LoaderCircle ? "motion-safe:animate-spin" : undefined}
				/>
				<strong className="text-h2">{status}</strong>
				<p className="tabular-nums">{summary}</p>
				{"plan" in attempt.selection && phase === "credited" && (
					<p>{t("me.quota.membership.addedPoints", { points: formatPoints(attempt.points, locale) })}</p>
				)}
			</div>
			{phase === "settling" ? (
				<p className="point-payment-note text-caption text-center">{t("me.quota.membership.settlingHint")}</p>
			) : phase === "credited" ? null : done ? (
				<Button variant="primary" block pill onClick={retrySelection}>
					{t("me.quota.membership.retryPayment")}
				</Button>
			) : phase === "checkFailed" ? (
				<Button block pill onClick={() => checkAgain((n) => n + 1)}>
					{t("commerce.checkAgain")}
				</Button>
			) : action?.type === "qr" && phase === "pending" && Date.now() < attempt.expiresAt ? (
				<div className="flex flex-col items-center gap-[var(--spacing-2)]">
					<BrandedQrCode value={action.url} label={t("commerce.billing.scanWechat")} />
					<p>{t("commerce.billing.scanWechat")}</p>
				</div>
			) : canContinue && !order.isPending ? (
				<>
					{!wechat && phase === "pending" && (
						<p className="point-payment-note text-caption">{t("me.quota.membership.cashierHint")}</p>
					)}
					<Button
						block
						pill
						variant={phase === "pending" ? "secondary" : "primary"}
						onClick={() => {
							if (paymentId && Date.now() >= attempt.expiresAt) {
								checkAgain((n) => n + 1);
								return;
							}
							if (action && action.type !== "qr" && paymentId) void open(action, paymentId);
							else void create(attempt);
						}}
					>
						{!wechat && <AlipayIcon />}
						{action?.type === "redirect" ? t("me.quota.membership.reopen") : t("me.quota.membership.continuePayment")}
					</Button>
				</>
			) : null}
		</div>
	);
	if (!planPayment.planAction) return content;
	return (
		<Overlay
			mode={mode}
			open
			size="small"
			mobilePresentation="sheet"
			title={t("me.quota.membership.orderTitle")}
			closeLabel={t("app.close")}
			onClose={() => {
				if (done && phase !== "credited") retrySelection();
				else setExpanded(false);
			}}
		>
			<div className="p-[var(--spacing-5)]">{content}</div>
		</Overlay>
	);
}
