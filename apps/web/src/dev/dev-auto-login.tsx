import { useData, useSessionStore } from "@yonder/ui-data";
import { useEffect, useRef } from "react";

const SKIP_KEY = "yonder.dev.skipAutoLogin";
const DEFAULT_NAME = "测试账号";

export interface DevTestAccount {
	id: string;
	displayName: string;
	phone?: string | null;
}

/**
 * True whenever the bundle runs in local dev mode or a test-preview build (`VITE_YONDER_DEV_AUTOLOGIN=1`).
 * Never enabled in production releases.
 */
export function isDevAutoLoginBuild(): boolean {
	return import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1";
}

export async function listDevTestAccounts(baseUrl = ""): Promise<DevTestAccount[] | null> {
	try {
		const res = await fetch(`${baseUrl}/v1/dev/accounts`, { credentials: "include" });
		if (!res.ok) return null;
		const body = (await res.json()) as { accounts?: DevTestAccount[] };
		return Array.isArray(body.accounts) ? body.accounts : [];
	} catch {
		return null;
	}
}

export async function createDevSession(baseUrl = "", accountId?: string): Promise<{ accessToken: string } | null> {
	let targetId = accountId;
	if (!targetId) {
		const accounts = await listDevTestAccounts(baseUrl);
		if (accounts === null) return null;
		targetId = accounts[0]?.id;
		if (!targetId) {
			const created = await fetch(`${baseUrl}/v1/dev/accounts`, {
				method: "POST",
				credentials: "include",
				headers: { "content-type": "application/json" },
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
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ accountId: targetId }),
	});
	if (!res.ok) return null;
	const session = (await res.json()) as { accessToken?: string };
	return session.accessToken ? { accessToken: session.accessToken } : null;
}

/**
 * Unified zero-login bootstrap for local development and internal test builds across Web, Desktop,
 * and Mobile. Automatically signs into a dev test account when the backend exposes `/v1/dev/*`;
 * silently stands down when connected to an online server without dev routes.
 */
export function DevAutoLogin({ baseUrl = "" }: { baseUrl?: string }) {
	const status = useSessionStore((state) => state.status);
	const booting = useSessionStore((state) => state.booting);
	const { startSession, realtime } = useData();
	const attempted = useRef(false);

	useEffect(() => {
		if (!isDevAutoLoginBuild()) return;
		if (booting || status !== "signed-out" || attempted.current) return;
		if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(SKIP_KEY) === "1") return;
		attempted.current = true;
		let cancelled = false;
		void createDevSession(baseUrl)
			.then(async (session) => {
				if (cancelled || !session) return;
				await startSession(session);
				realtime.connect();
			})
			.catch(() => {
				// Online server without /v1/dev/* endpoints: leave normal sign-in flow untouched.
			});
		return () => {
			cancelled = true;
		};
	}, [baseUrl, booting, realtime, startSession, status]);

	return null;
}
