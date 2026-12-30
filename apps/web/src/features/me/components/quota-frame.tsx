import { PageFrame, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";

type Swipe = { id: number; x: number; y: number; start: number; horizontal: boolean };

export function QuotaFrame({
	children,
	tier,
	tab,
	switchTab,
	action,
	locked = false,
}: {
	children: ReactNode;
	tier: string;
	tab?: "home" | "center" | undefined;
	switchTab: () => void;
	action?: ReactNode;
	locked?: boolean;
}) {
	const { t } = useTranslation();
	const phone = useShellChrome().mode === "mobile";
	const gesture = useRef<Swipe | null>(null);
	const wheel = useRef({ time: 0, distance: 0 });
	const plans = tab === "center";
	const tabs = tab && (
		<fieldset className="quota-tabs" aria-label={t("me.quota.membership.usageAndCredits")}>
			{(["home", "center"] as const).map((id) => (
				<button
					type="button"
					key={id}
					disabled={locked && id !== tab}
					aria-pressed={id === tab}
					onClick={() => {
						if (id !== tab) switchTab();
					}}
				>
					{t(`me.quota.membership.${id}`)}
				</button>
			))}
		</fieldset>
	);
	return (
		<div
			className="membership-page"
			data-tier={tier}
			data-quota-tab={tab}
			onPointerDown={(e) => {
				if (
					!tab ||
					locked ||
					!e.isPrimary ||
					e.button !== 0 ||
					!(e.target instanceof Element) ||
					!e.currentTarget.contains(e.target) ||
					e.target.closest("input,textarea,select,[role=radiogroup]")
				)
					return;
				if (e.pointerType === "touch" && (e.clientX < 24 || window.innerWidth - e.clientX < 24)) return;
				gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: e.timeStamp, horizontal: false };
			}}
			onPointerMove={(e) => {
				const g = gesture.current;
				if (!g || g.id !== e.pointerId) return;
				const dx = e.clientX - g.x,
					dy = e.clientY - g.y;
				if (!g.horizontal) {
					if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
					if (Math.abs(dx) < 1.35 * Math.abs(dy) || (plans ? dx < 0 : dx > 0)) {
						gesture.current = null;
						return;
					}
					g.horizontal = true;
					e.currentTarget.setPointerCapture(g.id);
				}
				e.currentTarget.style.setProperty("--quota-drag", `${Math.trunc(dx * 0.28)}px`);
			}}
			onPointerCancel={(e) => {
				gesture.current = null;
				e.currentTarget.style.removeProperty("--quota-drag");
			}}
			onPointerUp={(e) => {
				const g = gesture.current;
				if (!g || g.id !== e.pointerId) return;
				gesture.current = null;
				e.currentTarget.style.removeProperty("--quota-drag");
				const distance = (e.clientX - g.x) * (plans ? 1 : -1);
				if (
					g.horizontal &&
					!locked &&
					(distance > e.currentTarget.clientWidth * 0.18 || (distance > 40 && distance > (e.timeStamp - g.start) * 0.5))
				)
					switchTab();
			}}
			onWheel={(e) => {
				if (
					!tab ||
					locked ||
					!(e.target instanceof Node) ||
					!e.currentTarget.contains(e.target) ||
					e.ctrlKey ||
					Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.35
				)
					return;
				const w = wheel.current;
				if (e.timeStamp - w.time > 180) w.distance = 0;
				w.time = e.timeStamp;
				w.distance += e.deltaX * (plans ? -1 : 1);
				if (w.distance > 55) {
					w.distance = 0;
					switchTab();
				}
			}}
		>
			<PageFrame
				action={action}
				width="full"
				title={
					phone && tab ? (
						<span className="text-[var(--membership-ink)]">{t("me.quota.membership.usageAndCredits")}</span>
					) : (
						tabs
					)
				}
				afterTopBar={phone ? tabs : undefined}
			>
				{children}
			</PageFrame>
		</div>
	);
}
