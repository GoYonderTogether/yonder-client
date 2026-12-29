import { useEffect, useRef, useState } from "react";
import { detectEnvironment } from "./environment.ts";

export type SiteAccount = { maskedPhone: string; hasInviter: boolean; memberId?: string };
type Session = { account: SiteAccount | null };

export function sitePost(action: string, body: object = {}, signal?: AbortSignal) {
	return fetch(`/v1/auth/site/${action}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal: signal ?? null,
	});
}

async function readSiteSession(): Promise<SiteAccount | null> {
	const ticket = new URLSearchParams(location.hash.slice(1)).get("handoff");
	if (ticket) {
		history.replaceState(history.state, "", location.pathname + location.search);
		const response = await sitePost("exchange", { ticket }).catch(() => null);
		if (response?.ok) return ((await response.json()) as Session).account;
	}
	const session = await fetch("/v1/auth/site/session", { cache: "no-store" });
	return session.ok ? ((await session.json()) as Session).account : null;
}

export function useSiteSession(enabled = true) {
	const [account, setAccount] = useState<SiteAccount | null>();
	const pending = useRef<Promise<SiteAccount | null> | null>(null);
	useEffect(() => {
		if (!enabled) return;
		let active = true;
		// A second StrictMode effect must await the same single-use exchange.
		pending.current ??= readSiteSession().catch(() => null);
		void pending.current.then((value) => {
			if (active) setAccount(value);
		});
		return () => {
			active = false;
		};
	}, [enabled]);
	return [account, setAccount] as const;
}

// Prepare ahead of the gesture so WebKit can write the clipboard synchronously.
export function useDownloadHandoff(account: SiteAccount | null | undefined, downloadPage: boolean) {
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!account || detectEnvironment(navigator.userAgent, navigator.maxTouchPoints).type !== "in-app") return;
		let timer: number;
		let request: AbortController | undefined;
		async function issue() {
			request?.abort();
			window.clearTimeout(timer);
			if (document.hidden) return;
			request = new AbortController();
			const { signal } = request;
			const link = new URL("/download", location.origin);
			let delay = 15_000;
			try {
				const res = await sitePost("handoff", {}, signal);
				if (!res.ok) throw new Error();
				const { ticket, expiresIn } = (await res.json()) as { ticket: string; expiresIn: number };
				link.hash = new URLSearchParams({ handoff: ticket }).toString();
				delay = Math.max(5, expiresIn - 20) * 1000;
			} catch {
				// Downloads remain public even when the account cannot transfer.
			}
			if (signal.aborted) return;
			if (downloadPage) history.replaceState(history.state, "", link.href);
			setUrl(link.href);
			timer = window.setTimeout(issue, delay);
		}
		document.addEventListener("visibilitychange", issue);
		void issue();
		return () => {
			document.removeEventListener("visibilitychange", issue);
			request?.abort();
			window.clearTimeout(timer);
		};
	}, [account, downloadPage]);
	return url;
}
