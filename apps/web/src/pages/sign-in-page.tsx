import { AuthConsent } from "@yonder/auth-presentation";
import { clearInvite, useData } from "@yonder/ui-data";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { WechatWebEntry } from "../app/wechat-web.tsx";
import { AuthLayout, ForgotPasswordForm, SignInForm } from "../features/auth/index.ts";
import { TermsConsent } from "../features/auth/views/terms-consent.tsx";
import { IOS_DOWNLOAD_PATH } from "../features/landing/downloads.ts";
import { BUILD_VERSION } from "../lib/config.ts";
import { defaultMessagePath } from "../lib/default-message-path.ts";
import { useDeviceInfo } from "../lib/device-info.ts";

/**
 * `/sign-in`. One page for signing in and for creating an account: the server decides which it was
 * and says so with `isNewAccount`, and only a new account goes on to the setup steps.
 */
const PreviewAccounts =
	import.meta.env.VITE_YONDER_PREVIEW === "1" ? lazy(() => import("../features/preview/accounts.tsx")) : null;
export function SignInPage() {
	if (PreviewAccounts)
		return (
			<AuthLayout>
				<Suspense fallback={null}>
					<PreviewAccounts />
				</Suspense>
			</AuthLayout>
		);
	return <RegularSignInPage />;
}
function RegularSignInPage() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const [params] = useSearchParams();
	const { client, realtime, startSession, storage } = useData();
	const device = useDeviceInfo(storage, BUILD_VERSION);
	const [forgot, setForgot] = useState(false);
	const legalTrigger = useRef<HTMLAnchorElement | null>(null);
	const devOneTapEnabled = import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1";

	useEffect(() => {
		// The form is still hidden until React commits the route change, so wait for it to show.
		const focusWhenVisible = (framesLeft: number) => {
			const trigger = legalTrigger.current;
			if (trigger && !trigger.closest("[hidden]")) trigger.focus();
			else if (framesLeft > 0) requestAnimationFrame(() => focusWhenVisible(framesLeft - 1));
		};
		const restoreFocus = () => {
			if (window.location.pathname !== location.pathname) return;
			requestAnimationFrame(() => focusWhenVisible(30));
		};
		window.addEventListener("popstate", restoreFocus);
		return () => window.removeEventListener("popstate", restoreFocus);
	}, [location.pathname]);

	const next = params.get("next");

	const onSignedIn = useCallback(
		async (result: { isNewAccount: boolean; accessToken: string; refreshToken?: string }) => {
			// The previous account's cache must not be visible for a moment under the new one.
			await startSession(result);
			if (next === IOS_DOWNLOAD_PATH) navigate(IOS_DOWNLOAD_PATH, { replace: true });
			else if (result.isNewAccount) navigate("/setup/you", { replace: true });
			else navigate(next?.startsWith("/") && !next.startsWith("//") ? next : defaultMessagePath(), { replace: true });
		},
		[navigate, next, startSession],
	);

	const onDevOneTapSignIn = useCallback(async () => {
		if (!(import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1")) return;
		const { createDevSession } = await import("../dev/dev-auto-login.tsx");
		const session = await createDevSession(client.baseUrl);
		if (!session) throw new Error("当前服务端未开启本地免密测试接口，请确认本地开发后端已启动");
		await onSignedIn(session);
		realtime.connect();
	}, [client.baseUrl, onSignedIn, realtime]);

	const onOpenLegal = useCallback(
		(document: "terms" | "privacy", trigger: HTMLAnchorElement) => {
			legalTrigger.current = trigger;
			navigate(`/${document}`, { state: { backgroundLocation: location } });
		},
		[location, navigate],
	);

	return (
		<AuthLayout
			footer={
				forgot ? undefined : (
					<AuthConsent as="div">
						<TermsConsent onOpenLegal={onOpenLegal} />
					</AuthConsent>
				)
			}
		>
			{forgot ? (
				<ForgotPasswordForm
					onCancel={() => setForgot(false)}
					onDone={() => {
						setForgot(false);
						navigate(next === IOS_DOWNLOAD_PATH ? location.pathname + location.search : "/sign-in", { replace: true });
					}}
				/>
			) : (
				<>
					<SignInForm
						onOpenLegal={(document, trigger) => {
							legalTrigger.current = trigger;
							navigate(`/${document}`, { state: { backgroundLocation: location } });
						}}
						device={device}
						onSignedIn={(result) => void onSignedIn(result)}
						onDevOneTapSignIn={devOneTapEnabled ? onDevOneTapSignIn : undefined}
						renderAlternative={(options) => (
							<WechatWebEntry
								mode="sign-in"
								device={device}
								{...options}
								onSignedIn={(result) => {
									clearInvite(storage);
									return onSignedIn(result);
								}}
							/>
						)}
					/>
					<button
						type="button"
						onClick={() => setForgot(true)}
						className="mt-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)] underline underline-offset-2"
					>
						{t("auth.forgotPassword")}
					</button>
				</>
			)}
		</AuthLayout>
	);
}
