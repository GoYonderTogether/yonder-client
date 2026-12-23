import { Button } from "@yonder/ui-components";
import { useData, useSessionStore } from "@yonder/ui-data";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { defaultMessagePath } from "../lib/default-message-path.ts";
import { isTauri } from "../lib/keychain.ts";

const SKIP_KEY = "yonder.dev.skipAutoLogin";
const DEFAULT_NAME = "测试账号";

export interface DevTestAccount {
	accountId?: string;
	id?: string;
	displayName?: string | null;
	phone?: string | null;
}

export interface DevSessionResult {
	accessToken: string;
	refreshToken?: string;
	isNewAccount: boolean;
}

/**
 * True whenever the bundle runs in local dev mode or a test-preview build (`VITE_YONDER_DEV_AUTOLOGIN=1`).
 * Never enabled in production releases.
 */
export function isDevAutoLoginBuild(): boolean {
	return import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1";
}

function devHeaders(jsonBody = false): Record<string, string> {
	return {
		...(jsonBody ? { "content-type": "application/json" } : {}),
		...(isTauri() ? { "X-Yonder-Client": "shell" } : {}),
	};
}

export async function listDevTestAccounts(baseUrl = ""): Promise<DevTestAccount[] | null> {
	try {
		const res = await fetch(`${baseUrl}/v1/dev/accounts`, {
			credentials: "include",
			headers: devHeaders(),
		});
		if (!res.ok) return null;
		const body = (await res.json()) as { accounts?: DevTestAccount[] };
		return Array.isArray(body.accounts) ? body.accounts : [];
	} catch {
		return null;
	}
}

export async function createDevSession(baseUrl = "", accountId?: string): Promise<DevSessionResult | null> {
	let targetId = accountId;
	if (!targetId) {
		const accounts = await listDevTestAccounts(baseUrl);
		if (accounts === null) return null;
		// Prefer an existing account that already has a display name so onboarding is skipped.
		const ready = accounts.find((entry) => Boolean(entry.displayName?.trim())) ?? accounts[0];
		targetId = ready?.accountId ?? ready?.id;
		if (!targetId) {
			const created = await fetch(`${baseUrl}/v1/dev/accounts`, {
				method: "POST",
				credentials: "include",
				headers: devHeaders(true),
				body: JSON.stringify({ displayName: DEFAULT_NAME }),
			});
			if (!created.ok) return null;
			targetId = ((await created.json()) as { accountId?: string }).accountId;
		}
	}
	if (!targetId) return null;
	const res = await fetch(`${baseUrl}/v1/dev/session`, {
		method: "POST",
		credentials: "include",
		headers: devHeaders(true),
		body: JSON.stringify({ accountId: targetId }),
	});
	if (!res.ok) return null;
	const session = (await res.json()) as { accessToken?: string; refreshToken?: string; isNewAccount?: boolean };
	if (!session.accessToken) return null;
	return {
		accessToken: session.accessToken,
		...(session.refreshToken ? { refreshToken: session.refreshToken } : {}),
		isNewAccount: Boolean(session.isNewAccount),
	};
}

/**
 * Unified zero-login bootstrap for local development and internal test builds across Web, Desktop,
 * and Mobile. Automatically signs into a dev test account when the backend exposes `/v1/dev/*`;
 * silently stands down when connected to an online server without dev routes.
 */
export function DevAutoLogin() {
	const status = useSessionStore((state) => state.status);
	const booting = useSessionStore((state) => state.booting);
	const { client, startSession, realtime } = useData();
	const baseUrl = client.baseUrl;
	const navigate = useNavigate();
	const location = useLocation();
	const request = useRef<Promise<DevSessionResult | null> | null | undefined>(undefined);
	const started = useRef(false);

	useEffect(() => {
		if (status !== "signed-in") return;
		request.current = null;
		if (!started.current) return;
		started.current = false;
		if (location.pathname !== "/sign-in") return;
		const next = new URLSearchParams(location.search).get("next");
		const target =
			next?.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : defaultMessagePath();
		void navigate(target, { replace: true });
	}, [location, navigate, status]);

	useEffect(() => {
		if (!isDevAutoLoginBuild()) return;
		if (booting || status !== "signed-out" || request.current === null) return;
		if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(SKIP_KEY) === "1") return;
		// StrictMode can replay this effect while the same session request is still pending.
		request.current ??= createDevSession(baseUrl);
		let cancelled = false;
		void request.current
			.then(async (session) => {
				if (cancelled || !session || request.current === null) return;
				// Consume once so signing out later cannot restore this session.
				request.current = null;
				started.current = true;
				await startSession(session);
				realtime.connect();
			})
			.catch(() => {
				if (!cancelled) started.current = false;
				// Online server without /v1/dev/* endpoints: leave normal sign-in flow untouched.
			});
		return () => {
			cancelled = true;
		};
	}, [baseUrl, booting, realtime, startSession, status]);

	return null;
}

/**
 * One-tap dev sign-in button rendered on `/sign-in` only in dev / internal test builds.
 * Lets testers enter the built-in test account with a single tap — no phone, SMS code, or password.
 */
export function DevQuickSignInButton({
	onSignedIn,
	disabled,
}: {
	onSignedIn: (result: DevSessionResult) => Promise<void> | void;
	disabled?: boolean;
}) {
	const { client, realtime } = useData();
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (!isDevAutoLoginBuild()) return null;

	const trigger = async () => {
		setLoading(true);
		setError(null);
		try {
			const session = await createDevSession(client.baseUrl);
			if (!session) {
				setError("当前后端未开启本地免密测试接口（/v1/dev/*）");
				return;
			}
			await onSignedIn(session);
			realtime.connect();
		} catch {
			setError("免密登录测试账号失败，请确认本机开发服务已启动");
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className="flex w-full flex-col gap-[var(--spacing-2)]">
			<Button
				type="button"
				variant="secondary"
				size="lg"
				block
				loading={loading}
				disabled={disabled || loading}
				onClick={() => void trigger()}
			>
				{loading ? "正在登录测试账号…" : "免密一键登录（测试账号）"}
			</Button>
			{error ? (
				<p role="alert" className="text-center text-caption text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
		</div>
	);
}
