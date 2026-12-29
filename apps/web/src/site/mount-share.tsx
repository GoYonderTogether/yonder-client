import type { PublicShareLink } from "@yonder/protocol";
import { resolveLocale } from "@yonder/ui-i18n";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { copyText } from "../lib/clipboard.ts";
import "../index.css";

type Reading = "loading" | "unavailable" | "error" | PublicShareLink;

// Public site requests deliberately have no app client, credentials or auth recovery.
async function readShare(code: string, signal: AbortSignal): Promise<Reading> {
	const response = await fetch(`/v1/links/${code}`, {
		cache: "no-store",
		credentials: "omit",
		referrerPolicy: "no-referrer",
		signal,
	});
	if ([404, 410].includes(response.status)) return "unavailable";
	if (!response.ok) return "error";
	const link: PublicShareLink = await response.json();
	if (link?.code !== code || typeof link.text !== "string" || !["messages", "meeting"].includes(link.kind))
		return "error";
	return link;
}

export function SharePage({ code, en }: { code: string | undefined; en: boolean }) {
	const [reading, setReading] = useState<Reading>(code ? "loading" : "unavailable");
	const [copied, setCopied] = useState<boolean>();
	const t = (zh: string, english: string) => (en ? english : zh);
	useEffect(() => {
		if (!code) return;
		let request: AbortController | undefined;
		// Back/forward cache and background tabs must re-check access before displaying a snapshot.
		function clear() {
			request?.abort();
			setReading("loading");
			setCopied(undefined);
		}
		function load() {
			clear();
			if (document.hidden || !code) return;
			request = new AbortController();
			const { signal } = request;
			void readShare(code, signal)
				.catch(() => "error" as const)
				.then((value) => {
					if (!signal.aborted) setReading(value);
				});
		}
		function restore(event: PageTransitionEvent) {
			if (event.persisted) load();
		}
		load();
		window.addEventListener("pagehide", clear);
		window.addEventListener("pageshow", restore);
		document.addEventListener("visibilitychange", load);
		return () => {
			request?.abort();
			window.removeEventListener("pagehide", clear);
			window.removeEventListener("pageshow", restore);
			document.removeEventListener("visibilitychange", load);
		};
	}, [code]);
	return (
		<main className="mx-auto max-w-[var(--width-reading)] px-[var(--spacing-5)] py-[var(--spacing-6)]">
			<header className="flex items-center justify-between gap-[var(--spacing-4)]">
				<a href="/" rel="noreferrer" className="flex items-center gap-[var(--spacing-2)] font-semibold">
					<img alt="" src="/favicon.svg" className="size-[var(--spacing-6)]" />
					Yonder
				</a>
				<nav className="flex items-center gap-[var(--spacing-5)] text-body">
					<a href="/login" target="_blank" rel="noopener noreferrer">
						{t("登录", "Log in")}
					</a>
					<a href="/download" target="_blank" rel="noopener noreferrer">
						{t("下载", "Download")}
					</a>
				</nav>
			</header>
			<article className="mt-[var(--spacing-8)] border-t border-[var(--color-border-subtle)] pt-[var(--spacing-6)]">
				{typeof reading === "string" ? (
					<p role="status">
						{reading === "loading"
							? t("正在加载…", "Loading…")
							: reading === "unavailable"
								? t("链接已失效，请联系分享人。", "This link is no longer available. Ask the sender for a new one.")
								: t("暂时无法打开，请刷新重试。", "Unable to open this link. Refresh to try again.")}
					</p>
				) : (
					<>
						<h1 className="text-[length:var(--text-title)] font-semibold">
							{reading.kind === "meeting" ? t("录音纪要", "Meeting notes") : t("聊天记录", "Shared messages")}
						</h1>
						<p dir="auto" className="my-[var(--spacing-6)] whitespace-pre-wrap break-words leading-relaxed select-text">
							{reading.text}
						</p>
						<button
							type="button"
							className="inline-flex min-h-[var(--hit-target)] items-center gap-[var(--spacing-2)] rounded-[var(--radius-full)] bg-[var(--color-text-primary)] px-[var(--spacing-5)] font-medium text-[var(--color-bg-base)] cursor-pointer"
							onClick={async () => setCopied(await copyText(reading.text, { fallback: true }))}
						>
							{copied ? <Check size={16} /> : <Copy size={16} />}
							{copied ? t("已复制", "Copied") : t("复制全文", "Copy text")}
						</button>
						<p role="status" className="mt-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
							{copied === false
								? t("请选中正文手动复制。", "Select the text to copy it manually.")
								: t("粘贴到 Yonder 聊天中，继续提问。", "Paste into a Yonder chat to ask a follow-up.")}
						</p>
					</>
				)}
			</article>
		</main>
	);
}

export function mountShare(root: HTMLElement, code: string | undefined) {
	const locale = resolveLocale(navigator.language);
	document.documentElement.lang = locale;
	document.title = locale === "en" ? "Shared with you · Yonder" : "分享内容 · Yonder";
	createRoot(root).render(<SharePage code={code} en={locale === "en"} />);
}
