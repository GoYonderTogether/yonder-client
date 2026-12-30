import type { Locale } from "@yonder/ui-i18n";
import { landingResources } from "@yonder/ui-i18n/landing";
import { ArrowRight, Check, Copy, Download, RotateCw } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { copyText } from "../../../lib/clipboard.ts";
import { resolveDownload } from "../downloads.ts";
import { type SiteAccount, sitePost, useDownloadHandoff, useSiteSession } from "../site-session.ts";
import { SiteAccountMenu } from "./site-account.tsx";
import "./invite-onboarding.css";

interface InviterInfo {
	handle?: string;
	displayName?: string | null;
	avatarUrl?: string | null;
}

type Stage = "phone" | "otp" | "download";
type Completion = "bound" | "existing" | "new";

function maskPhone(raw: string): string {
	const digits = raw.replace(/\D/g, "");
	if (digits.length === 11) return `${digits.slice(0, 3)} ···· ${digits.slice(7)}`;
	return digits;
}

function parseErrorMessage(data: unknown, fallback: string): string {
	if (!data || typeof data !== "object") return fallback;
	const err = (data as { error?: { code?: string; message?: string } }).error;
	switch (err?.code) {
		case "invite_required":
			return "请通过邀请链接注册。";
		case "invite_invalid":
		case "invite_exhausted":
		case "invite_expired":
			return "这个邀请链接已失效或名额已满。";
		case "code_invalid":
			return "验证码不正确，请重新输入。";
		case "code_expired":
			return "验证码已过期，请重新发送。";
		case "rate_limited":
			return "操作太频繁了，请稍后再试。";
		case "sms_not_configured":
			return "短信服务暂不可用，请稍后重试。";
		default:
			return err?.message || fallback;
	}
}

export function InviteOnboarding({
	mode,
	signedIn,
	inviteCode,
	version,
	iosUrl,
	locale,
}: {
	mode: "invite" | "download" | "login";
	signedIn?: (account: SiteAccount, en: boolean) => ReactNode;
	inviteCode?: string | undefined;
	version: string;
	iosUrl?: string | undefined;
	locale: Locale;
}) {
	const en = locale === "en";
	const t = useCallback((zhText: string, enText: string) => (en ? enText : zhText), [en]);
	const [account, setAccount] = useSiteSession();
	const [complete, setComplete] = useState<Completion>();
	const [step, setStage] = useState<Stage>(mode === "download" ? "download" : "phone");
	const stage = account && signedIn ? "quota" : account && (mode === "login" || account.hasInviter) ? "download" : step;
	const [inviter, setInviter] = useState<InviterInfo | null>(null);
	const [inviteError, setInviteError] = useState<string | null>(null);

	const [phone, setPhone] = useState("");
	const [agreed, setAgreed] = useState(false);
	const [otp, setOtp] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [resendIn, setResendIn] = useState(0);
	const [copied, setCopied] = useState<boolean | null>(null);

	const otpInputRef = useRef<HTMLInputElement>(null);
	const download = resolveDownload(version, iosUrl);
	const unsupportedWindows = download.environment.type === "unsupported-windows";
	const inApp = download.environment.type === "in-app";
	const [selected, select] = useState(() => {
		const started =
			mode === "download" && document.querySelector<HTMLElement>("[data-landing-intro]")?.dataset.downloading;
		return started && started === download.href ? download.recommended?.platform : undefined;
	});
	const guide =
		selected === "windows" || selected === "macos" || selected === "android"
			? landingResources[locale].translation.landing.install[selected]
			: null;
	const handoff = useDownloadHandoff(stage === "download" ? account : null, true);
	const publicDownloadUrl = handoff ?? new URL("/download", window.location.origin).href;
	const [testFlight, setTestFlight] = useState<string>();
	useEffect(() => {
		if (stage !== "download" || inApp || !download.testFlightPath) return;
		void import("../testflight-invitation.ts")
			.then(({ invitation }) => {
				if (invitation?.startsWith("https://testflight.apple.com/join/")) setTestFlight(invitation);
			})
			.catch(() => {});
	}, [stage, inApp, download.testFlightPath]);

	useEffect(() => {
		document.documentElement.lang = locale;
		document.title =
			stage === "quota"
				? t("会员与点数 · Yonder", "Membership and points · Yonder")
				: stage === "download"
					? t("下载 Yonder", "Download Yonder")
					: mode === "login"
						? t("登录 Yonder", "Sign in to Yonder")
						: t("Yonder · 接受邀请", "Yonder · Accept invitation");
	}, [locale, mode, stage, t]);

	const previewInvite = mode === "invite" && stage !== "download" && account !== undefined;
	useEffect(() => {
		if (!previewInvite || !inviteCode) return;
		let cancelled = false;
		void fetch("/v1/invite/resolve", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ code: inviteCode }),
		})
			.then(async (res) => {
				const data = (await res.json().catch(() => null)) as {
					valid?: boolean;
					kind?: string;
					inviter?: InviterInfo;
				} | null;
				if (cancelled) return;
				if (!res.ok || !data?.valid) {
					setInviteError(t("这个邀请链接已失效或名额已满。", "This invitation link is no longer valid."));
					return;
				}
				if (data.kind === "personal" && data.inviter) setInviter(data.inviter);
			})
			.catch(() => {
				// Keep the sign-in flow usable even if the preview lookup times out.
			});
		return () => {
			cancelled = true;
		};
	}, [previewInvite, inviteCode, t]);

	useEffect(() => {
		if (resendIn <= 0) return;
		const timer = window.setTimeout(() => setResendIn((v) => Math.max(0, v - 1)), 1000);
		return () => window.clearTimeout(timer);
	}, [resendIn]);

	useEffect(() => {
		if (stage === "otp") otpInputRef.current?.focus();
	}, [stage]);

	const cleanPhone = phone.replace(/\D/g, "");
	const phoneReady = cleanPhone.length === 11;
	const inviterName = inviter?.displayName || null;

	async function sendSmsCode(event?: FormEvent) {
		event?.preventDefault();
		if (!phoneReady) {
			setError(t("请输入 11 位手机号。", "Enter a valid 11-digit phone number."));
			return;
		}
		if (!agreed) {
			setError(t("请先阅读并同意服务协议和隐私政策。", "Please agree to the Terms and Privacy Policy first."));
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await fetch("/v1/auth/code", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ target: `+86${cleanPhone}`, purpose: "sign_in" }),
			});
			const data = await res.json().catch(() => null);
			if (!res.ok) {
				setError(
					en
						? "Could not send verification code. Please try again."
						: parseErrorMessage(data, "验证码发送失败，请稍后重试。"),
				);
				return;
			}
			const nextCooldown =
				data &&
				typeof data === "object" &&
				typeof (data as { resendAfterSeconds?: unknown }).resendAfterSeconds === "number"
					? (data as { resendAfterSeconds: number }).resendAfterSeconds
					: 60;
			setResendIn(nextCooldown);
			setOtp("");
			setStage("otp");
		} catch {
			setError(t("网络开小差了，请稍后重试。", "Network error. Please try again."));
		} finally {
			setBusy(false);
		}
	}

	async function verifyCode(codeValue?: string) {
		if (busy || (!account && codeValue?.length !== 6)) return;
		setBusy(true);
		setError(null);
		try {
			const res = account
				? await sitePost("invite", { inviteCode })
				: await sitePost("sign-in", {
						target: `+86${cleanPhone}`,
						code: codeValue,
						agreeTerms: true,
						inviteCode,
					});
			const data = await res.json().catch(() => null);
			if (!res.ok) {
				setError(
					en
						? data?.error?.code === "invite_required"
							? "Use an invitation link to register."
							: account
								? "Could not accept this invitation."
								: "Verification failed. Please check the code and try again."
						: parseErrorMessage(data, "验证失败，请核对验证码后重试。"),
				);
				return;
			}
			setAccount(data.account);
			setOtp("");
			setPhone("");
			if (signedIn) return;
			setComplete(data.invite.applied ? "bound" : data.isNewAccount ? "new" : "existing");
			history.replaceState(history.state, "", "/download");
			setStage("download");
		} catch {
			setError(t("网络开小差了，请稍后重试。", "Network error. Please try again."));
		} finally {
			setBusy(false);
		}
	}

	const ios = download.catalog.ios;
	if (download.testFlightPath) ios.url = testFlight ?? null;
	const recommended =
		!inApp && new URLSearchParams(location.search).get("platform") === "ios" && ios.url ? ios : download.recommended;
	const otherPlatforms = Object.values(download.catalog).filter(
		(entry) => entry.platform !== "web" && entry.url && entry.platform !== recommended?.platform,
	);
	const platformLabels = {
		macos: "macOS",
		windows: "Windows",
		android: "Android",
		ios: "iOS",
		web: t("网页版", "Web"),
	};

	return (
		<div className="io-page">
			<header className="io-header">
				<a className="io-brand" href="/">
					<img src="/favicon.svg" alt="" />
					<span>Yonder</span>
				</a>
				<SiteAccountMenu account={account} en={en} login={mode === "download"} />
			</header>

			<main className={stage === "quota" ? undefined : "io-main"}>
				{stage === "quota" && account && signedIn?.(account, en)}
				{mode === "invite" && (
					<section className="io-steps" aria-label={t("邀请流程", "Invitation steps")}>
						<span className={`io-step ${stage === "download" ? "io-step-done" : "io-step-active"}`}>
							<span className="io-step-badge">
								{stage === "download" ? <Check size={13} strokeWidth={2.8} aria-hidden="true" /> : "1"}
							</span>
							{stage === "download"
								? complete === "bound"
									? t("已绑定邀请", "Joined")
									: complete === "new"
										? t("已注册", "Registered")
										: t("你已有账号", "Existing account")
								: account
									? t("接受邀请", "Accept invitation")
									: t("注册 / 登录", "Sign in")}
						</span>
						<span className={`io-step-line ${stage === "download" ? "io-step-line-done" : ""}`} />
						<span className={`io-step ${stage === "download" ? "io-step-active" : ""}`}>
							<span className="io-step-badge">2</span>
							{t("下载 Yonder", "Download")}
						</span>
					</section>
				)}

				{stage === "phone" && account !== undefined && (
					<section className="io-hero">
						<div className="io-mark">
							{inviter?.avatarUrl ? (
								<img src={inviter.avatarUrl} alt="" />
							) : (
								<img className="io-bot" src="/favicon.svg" alt="" />
							)}
						</div>
						<h1 className="io-title">
							{mode === "login"
								? t("登录 Yonder", "Sign in to Yonder")
								: inviterName
									? t(`${inviterName} 邀请你使用 Yonder`, `${inviterName} invited you to Yonder`)
									: t("邀请你一起使用 Yonder", "You’re invited to Yonder")}
						</h1>
						<p className="io-subtitle">{t("把聊过的事，接着做下去。", "Pick up where the conversation left off.")}</p>

						{account ? (
							<div className="io-form">
								<button type="button" className="io-primary-btn" disabled={busy} onClick={() => void verifyCode()}>
									{t("接受邀请", "Accept invitation")}
								</button>
								{error && (
									<p className="io-error" role="alert">
										{error}
									</p>
								)}
								<a href="/download" className="io-other-link">
									{t("直接下载", "Download directly")}
								</a>
							</div>
						) : (
							<form className="io-form" onSubmit={(e) => void sendSmsCode(e)} noValidate>
								<div data-focus-frame className="io-phone-pill boxed-edit">
									<span className="io-dial">+86</span>
									<input
										data-focus-proxy
										type="tel"
										inputMode="numeric"
										autoComplete="tel-national"
										placeholder={t("请输入手机号", "Enter phone number")}
										value={phone}
										maxLength={11}
										onChange={(e) => {
											setPhone(e.target.value.replace(/\D/g, "").slice(0, 11));
											if (error) setError(null);
										}}
										className="io-phone-input"
									/>
									<button
										type="submit"
										className="io-arrow-btn"
										disabled={!phoneReady || busy}
										aria-label={t("发送验证码", "Send code")}
									>
										<ArrowRight size={20} aria-hidden="true" />
									</button>
								</div>
								<label data-focus-frame className="io-agree">
									<input
										data-focus-proxy
										type="checkbox"
										checked={agreed}
										onChange={(e) => {
											setAgreed(e.target.checked);
											if (error) setError(null);
										}}
									/>
									<span>
										{t("已阅读并同意", "I agree to the")}{" "}
										<a href="/terms" target="_blank" rel="noopener noreferrer">
											{t("服务协议", "Terms")}
										</a>{" "}
										{t("和", "and")}{" "}
										<a href="/privacy" target="_blank" rel="noopener noreferrer">
											{t("隐私政策", "Privacy Policy")}
										</a>
									</span>
								</label>
								{(inviteError || error) && (
									<p className="io-error" role="alert">
										{error || inviteError}
									</p>
								)}
								{mode === "invite" && (
									<a className="io-other-link" href="/download">
										{t("已有账号？直接下载", "Already have an account? Download directly")}
									</a>
								)}
							</form>
						)}
					</section>
				)}

				{stage === "otp" && (
					<section className="io-hero">
						<div className="io-mark">
							<img className="io-bot" src="/favicon.svg" alt="" />
						</div>
						<h1 className="io-title">{t("输入验证码", "Enter verification code")}</h1>
						<p className="io-subtitle">
							{t(`已发送至 ${maskPhone(phone)}`, `Sent to ${maskPhone(phone)}`)}
							<button
								type="button"
								className="io-change-btn"
								onClick={() => {
									setStage("phone");
									setError(null);
								}}
							>
								{t("更换", "Change")}
							</button>
						</p>

						<form
							className="io-form"
							onSubmit={(e) => {
								e.preventDefault();
								void verifyCode(otp);
							}}
						>
							<div className="io-otp-wrap">
								<input
									ref={otpInputRef}
									type="text"
									inputMode="numeric"
									autoComplete="one-time-code"
									maxLength={6}
									value={otp}
									onChange={(e) => {
										const next = e.target.value.replace(/\D/g, "").slice(0, 6);
										setOtp(next);
										if (error) setError(null);
										if (next.length === 6) void verifyCode(next);
									}}
									className="io-otp-input"
									aria-label={t("6 位验证码", "6-digit verification code")}
								/>
								{Array.from({ length: 6 }, (_, i) => {
									const digit = otp[i] ?? "";
									const active = i === Math.min(otp.length, 5);
									return (
										<span
											// biome-ignore lint/suspicious/noArrayIndexKey: fixed 6 OTP slots
											key={i}
											aria-hidden="true"
											className={`io-otp-cell ${active ? "io-otp-cell-active" : ""}`}
										>
											{digit}
										</span>
									);
								})}
							</div>

							<button
								type="button"
								className="io-resend"
								disabled={resendIn > 0 || busy}
								onClick={() => void sendSmsCode()}
							>
								<RotateCw size={13} style={{ display: "inline", marginRight: 5, verticalAlign: "-2px" }} />
								{resendIn > 0
									? t(`${resendIn} 秒后重发`, `Resend in ${resendIn}s`)
									: t("重新发送验证码", "Resend code")}
							</button>

							<button type="submit" className="io-primary-btn" disabled={otp.length !== 6 || busy}>
								{busy ? t("验证中…", "Verifying…") : t("下一步", "Continue")}
							</button>

							{error && (
								<p className="io-error" role="alert">
									{error}
								</p>
							)}
						</form>
					</section>
				)}

				{stage === "download" && (
					<section className="io-hero">
						<div className="io-mark">
							<img className="io-bot" src="/favicon.svg" alt="" />
						</div>
						<h1 className="io-title">{t("下载 Yonder", "Download Yonder")}</h1>
						<p className="io-subtitle">{t("把聊过的事，接着做下去。", "Pick up where the conversation left off.")}</p>

						<div className="io-download-card">
							{inApp || (unsupportedWindows && !recommended) ? (
								<>
									<button
										type="button"
										className="io-primary-btn"
										disabled={inApp && (account === undefined || Boolean(account && !handoff))}
										onClick={() => void copyText(publicDownloadUrl, { fallback: true }).then((ok) => setCopied(ok))}
									>
										<Copy size={17} aria-hidden="true" />
										{copied === true
											? t("已复制下载链接", "Link copied")
											: copied === false
												? t("复制失败", "Copy failed")
												: t("复制下载链接", "Copy download link")}
									</button>
									<p className="io-meta">
										{unsupportedWindows
											? landingResources[locale].translation.landing.unsupportedWindows
											: t(
													"也可点右上角 ···，选择“在浏览器中打开”",
													"Or tap ··· in the top right and choose “Open in Browser”.",
												)}
									</p>
								</>
							) : recommended?.url ? (
								<>
									<a
										className="io-primary-btn"
										href={recommended.url}
										onClick={() => select(recommended.platform)}
										target={recommended.platform === "ios" ? "_blank" : undefined}
										rel="noopener noreferrer"
									>
										<Download size={18} aria-hidden="true" />
										{recommended.platform === "ios"
											? t("加入内测", "Join the beta")
											: t(
													`下载 ${platformLabels[recommended.platform]} 版`,
													`Download for ${platformLabels[recommended.platform]}`,
												)}
									</a>
									{!guide && (
										<p className="io-meta">
											{recommended.platform === "macos"
												? t(`版本 ${version} · Apple silicon`, `Version ${version} · Apple silicon`)
												: recommended.platform === "windows"
													? t(`版本 ${version} · 64 位 Windows 10+`, `Version ${version} · 64-bit Windows 10+`)
													: recommended.platform === "android"
														? t("Android 安装包 · APK", "Android APK installer")
														: t("前往 TestFlight 安装", "Install via TestFlight")}
										</p>
									)}
								</>
							) : (
								<a className="io-primary-btn" href="/#get">
									<Download size={18} aria-hidden="true" />
									{t("选择下载平台", "Choose a platform")}
								</a>
							)}

							{!inApp && guide && (
								<p role="status" className="io-meta">
									{guide}
								</p>
							)}
							{!inApp && otherPlatforms.length > 0 && (
								<div className="io-others">
									{otherPlatforms.map((entry) => (
										<a
											key={entry.platform}
											className="io-other-link"
											href={entry.url ?? "#"}
											onClick={() => select(entry.platform)}
										>
											{platformLabels[entry.platform]}
										</a>
									))}
								</div>
							)}
						</div>
					</section>
				)}
			</main>

			<footer className="io-footer">
				© {new Date().getFullYear()} Yonder · <a href="/terms">{t("服务协议", "Terms")}</a> ·{" "}
				<a href="/privacy">{t("隐私政策", "Privacy")}</a>
			</footer>
		</div>
	);
}
