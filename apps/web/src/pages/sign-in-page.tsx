import { AuthConsent } from "@yonder/auth-presentation";
import { clearInvite, useData } from "@yonder/ui-data";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { WechatWebEntry } from "../app/wechat-web.tsx";
import { AuthLayout, ForgotPasswordForm, SignInForm, type SignInFormProps } from "../features/auth/index.ts";
import { TermsConsent } from "../features/auth/views/terms-consent.tsx";
import { IOS_DOWNLOAD_PATH } from "../features/landing/downloads.ts";
import { BUILD_VERSION } from "../lib/config.ts";
import { defaultMessagePath } from "../lib/default-message-path.ts";
import { useDeviceInfo } from "../lib/device-info.ts";
import { setupPath } from "./setup/setup-steps.ts";

/**
 * `/sign-in`. One page for signing in and for creating an account: the server decides which it was
 * and whether a previously registered account is still waiting for its first app setup.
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
		async (result: Parameters<SignInFormProps["onSignedIn"]>[0]) => {
			// The previous account's cache must not be visible for a moment under the new one.
			await startSession(result);
			// A download or an explicit deep link has its own destination. The app's home entry
			// also handles people who first registered on the invitation page.
			const home = defaultMessagePath();
			const destination = next?.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : home;
			const setup =
				(destination === home || destination === "/") && (result.isNewAccount || result.me?.onboardingRequired);
			navigate(setup ? setupPath("you") : destination, { replace: true });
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
			entry={!forgot}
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
				<SignInForm
					onOpenLegal={(document, trigger) => {
						legalTrigger.current = trigger;
						navigate(`/${document}`, { state: { backgroundLocation: location } });
					}}
					onForgotPassword={() => setForgot(true)}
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
			)}
		</AuthLayout>
	);
}
