import { Button, InlineError, TextField } from "@yonder/ui-components";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../../../lib/keychain.ts";
import { ProviderLink } from "../../../lib/provider-link.tsx";

import { ConnectorPanel } from "./connector-panel.tsx";

async function invoke<T>(name: string, args?: Record<string, unknown>): Promise<T> {
	return (await import("@tauri-apps/api/core")).invoke<T>(name, args);
}
type Result = { status: string };

export function hasNativeQQMail() {
	return isTauri() && /Macintosh|Mac OS X/.test(navigator.userAgent) && !/iPhone|iPad/.test(navigator.userAgent);
}

export function QQMailSetup({ onClose }: { onClose: () => void }) {
	const { t } = useTranslation();
	const [entering, setEntering] = useState(false);
	const [address, setAddress] = useState("");
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<Result>();
	const step = result?.status === "verified" ? "verified" : entering ? "entry" : "review";
	const slot = useRef<HTMLDivElement>(null);
	const generation = useRef(0);

	useEffect(() => {
		if (step !== "entry") return;
		let position = "";
		let raf = 0;
		const place = () => {
			raf = 0;
			const rect = slot.current?.getBoundingClientRect();
			if (rect?.width && rect.height) {
				const frame = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
				const next = JSON.stringify(frame);
				if (next !== position) {
					position = next;
					void invoke("qq_mail_field_place", frame).catch(() => setResult({ status: "not_verified" }));
				}
			}
		};
		const schedule = () => {
			if (!raf) raf = requestAnimationFrame(place);
		};
		schedule();
		const target = slot.current;
		const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
		if (target && observer) observer.observe(target);
		window.addEventListener("resize", schedule);
		window.addEventListener("scroll", schedule, true);
		return () => {
			if (raf) cancelAnimationFrame(raf);
			observer?.disconnect();
			window.removeEventListener("resize", schedule);
			window.removeEventListener("scroll", schedule, true);
			void invoke("qq_mail_field_clear").catch(() => {});
		};
	}, [step]);

	function close() {
		generation.current++;
		onClose();
	}

	async function verify() {
		const request = ++generation.current;
		setBusy(true);
		setResult(undefined);
		try {
			const response = await invoke<Result>("qq_mail_verify", { address: address.trim(), search: "" });
			if (request !== generation.current) return;
			setResult(response);
		} catch {
			if (request === generation.current) setResult({ status: "not_verified" });
		} finally {
			if (request === generation.current) setBusy(false);
		}
	}
	const status =
		result &&
		t(`connectors.qqMail.status.${result.status}`, { defaultValue: t("connectors.qqMail.status.not_verified") });

	return (
		<ConnectorPanel
			onClose={close}
			preview={{
				title: t("connectors.qqMail.title"),
				artwork: "qq-mail",
				description: t("connectors.qqMail.summary"),
				content: (
					<div className="flex flex-col gap-[var(--spacing-4)]">
						{step === "review" ? (
							<>
								<p className="text-caption text-[var(--color-text-secondary)]">{t("connectors.qqMail.permissions")}</p>
								<p className="text-body">
									{t("connectors.mail.form.qqGuide")}{" "}
									<ProviderLink href="https://mail.qq.com/">{t("connectors.mail.form.qqOpen")}</ProviderLink>
								</p>
							</>
						) : null}
						{step === "entry" ? (
							<>
								<TextField
									label={t("connectors.qqMail.address")}
									autoComplete="off"
									type="email"
									value={address}
									onChange={(event) => setAddress(event.target.value)}
								/>
								<div>
									<p>{t("connectors.qqMail.code")}</p>
									<div ref={slot} aria-hidden className="mt-[var(--spacing-1)] h-[var(--control-lg,40px)] w-full" />
									<p className="text-caption text-[var(--color-text-secondary)]">
										{t("connectors.qqMail.codeNote")}{" "}
										<ProviderLink href="https://mail.qq.com/">{t("connectors.mail.form.qqOpen")}</ProviderLink>
									</p>
								</div>
							</>
						) : null}
						{status && step !== "verified" ? (
							<InlineError>{status}</InlineError>
						) : status ? (
							<p role="status" className="text-body">
								{status}
							</p>
						) : null}
						<div className="flex justify-end gap-[var(--spacing-2)]">
							<Button variant="secondary" onClick={close}>
								{t(step === "verified" ? "connectors.qqMail.complete" : "app.cancel")}
							</Button>
							{step !== "verified" ? (
								<Button
									disabled={step === "entry" && (busy || !address.trim())}
									onClick={step === "review" ? () => setEntering(true) : () => void verify()}
								>
									{t(
										step === "review"
											? "connectors.qqMail.continue"
											: busy
												? "connectors.qqMail.verifying"
												: "connectors.qqMail.verify",
									)}
								</Button>
							) : null}
						</div>
					</div>
				),
			}}
		/>
	);
}
