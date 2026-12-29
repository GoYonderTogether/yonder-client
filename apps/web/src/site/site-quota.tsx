import { ApiError } from "@yonder/api-client";
import type { QuotaResponse } from "@yonder/protocol";
import { Button, Segmented } from "@yonder/ui-components";
import { createI18n } from "@yonder/ui-i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import type { SiteAccount } from "../features/landing/site-session.ts";
import { PaymentCheckout, type PaymentServices } from "../features/me/components/quota-payment.tsx";
import { pointProviders } from "../lib/payment-providers.ts";

type Catalog = NonNullable<QuotaResponse["membership"]>;
type AccountQuota = { memberId: string; membership?: Catalog };
const tiers = ["free", "plus", "pro", "max"] as const;

async function request<T>(memberId: string, path = "", body?: object, signal?: AbortSignal): Promise<T> {
	const headers = new Headers({ "X-Yonder-Site": "checkout", "X-Yonder-Member": memberId });
	if (body) headers.set("Content-Type", "application/json");
	const response = await fetch(`/v1/auth/site/quota${path}`, {
		method: body ? "POST" : "GET",
		headers,
		body: body ? JSON.stringify(body) : null,
		cache: "no-store",
		credentials: "same-origin",
		redirect: "error",
		signal: signal ?? null,
	});
	if (!response.ok) {
		throw new ApiError({ code: "invalid_request", status: response.status, message: "Site checkout failed" });
	}
	return response.json();
}

export function SiteQuota({ account, en }: { account: SiteAccount; en: boolean }) {
	const i18n = useMemo(() => createI18n(en ? "en" : "zh-CN"), [en]);
	return (
		<I18nextProvider i18n={i18n}>
			<section className="io-main">
				<div className="w-full flex flex-col gap-[var(--spacing-5)] mt-[var(--spacing-5)] rounded-[var(--radius-panel)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] p-[var(--spacing-5)]">
					<h1 className="text-h1">{en ? "Membership and points" : "会员与点数"}</h1>
					<Purchase key={account.memberId} memberId={account.memberId} en={en} />
				</div>
			</section>
		</I18nextProvider>
	);
}

function Purchase({ memberId, en }: { memberId: string | undefined; en: boolean }) {
	const { t, i18n } = useTranslation();
	const [catalog, setCatalog] = useState<Catalog | null>();
	const [failed, setFailed] = useState(false);
	const [selected, select] = useState<string>();
	const [ordered, setOrdered] = useState(false);
	const [busy, setBusy] = useState(false);
	const refreshQuota = useCallback(
		async (signal?: AbortSignal) => {
			try {
				if (!memberId) throw Error();
				const data = await request<AccountQuota>(memberId, "", undefined, signal);
				if (data.memberId !== memberId) throw Error();
				if (!signal?.aborted) {
					setCatalog(data.membership ?? null);
					setFailed(false);
				}
			} catch {
				if (!signal?.aborted) setFailed(true);
			}
		},
		[memberId],
	);
	useEffect(() => {
		const controller = new AbortController();
		void refreshQuota(controller.signal);
		return () => controller.abort();
	}, [refreshQuota]);
	const services = useMemo<PaymentServices | undefined>(
		() =>
			memberId
				? {
						refreshQuota,
						read: (id, signal) => request(memberId, `/orders/${encodeURIComponent(id)}`, undefined, signal),
						quote: { mutateAsync: (selection) => request(memberId, "/quote", selection) },
						order: {
							isPending: busy,
							mutateAsync: async (selection) => {
								setBusy(true);
								try {
									return await request<Awaited<ReturnType<PaymentServices["order"]["mutateAsync"]>>>(
										memberId,
										"/orders",
										selection,
									);
								} finally {
									setBusy(false);
								}
							},
						},
					}
				: undefined,
		[memberId, busy, refreshQuota],
	);
	if (failed && !catalog)
		return (
			<>
				<p role="alert">{en ? "Unable to load your account." : "暂时无法读取账户。"}</p>
				<Button onClick={() => location.reload()}>{t("commerce.checkAgain")}</Button>
			</>
		);
	if (catalog === undefined || !services) return <p role="status">{t("app.loading")}</p>;
	const wallet = catalog?.wallet;
	const available =
		wallet &&
		catalog.checkout !== "preview" &&
		catalog.checkout !== "disabled" &&
		pointProviders(catalog.providers ?? (catalog.checkout === "alipay" ? ["alipay"] : [])).length > 0;
	const plans = wallet
		? catalog.plans.filter(({ id }) => id !== "free" && tiers.indexOf(id) >= tiers.indexOf(wallet.tier))
		: [];
	const choice = selected === "topup" ? undefined : (plans.find(({ id }) => id === selected) ?? plans[0]);
	const plan = choice?.id === "free" ? undefined : choice?.id;
	const activeDaily = wallet?.daily?.granted;
	const terms =
		!plan || !wallet
			? undefined
			: t(
					wallet.tier === "free"
						? "me.quota.membership.paidTerms"
						: wallet.tier !== plan
							? "me.quota.membership.upgradeHint"
							: activeDaily !== undefined && choice?.dailyPoints !== undefined && activeDaily !== choice.dailyPoints
								? "me.quota.membership.changedRenewHint"
								: "me.quota.membership.renewHint",
					{ activeDaily },
				);
	return (
		<>
			{failed ? (
				<p role="alert">{en ? "Refresh to see your new balance." : "请刷新页面查看最新余额。"}</p>
			) : (
				wallet && (
					<p className="text-body tabular-nums">
						{t("me.quota.membership.balanceTitle", { tier: t(`me.quota.membership.${wallet.tier}`) })}{" "}
						<strong>
							{(
								wallet.gift +
								wallet.membership +
								wallet.purchased +
								(wallet.legacy ?? 0) +
								(wallet.daily?.remaining ?? 0)
							).toLocaleString(i18n.language)}
						</strong>
					</p>
				)
			)}
			{!ordered &&
				(available ? (
					<Segmented
						aria-label={t("me.quota.membership.title")}
						size="lg"
						options={[
							...plans.map(({ id }) => ({ value: id, label: t(`me.quota.membership.${id}`) })),
							{ value: "topup", label: t("me.quota.membership.recharge") },
						]}
						value={plan ?? "topup"}
						onChange={select}
					/>
				) : (
					<p role="status">{t("me.quota.membership.unavailable")}</p>
				))}
			<PaymentCheckout
				storageKey={`yonder.site.point-order.${memberId}`}
				services={services}
				plan={plan}
				terms={terms}
				reminder={!available}
				onOrderChange={setOrdered}
			/>
		</>
	);
}
