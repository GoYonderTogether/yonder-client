import { resolveLocale } from "@yonder/ui-i18n";
import { createRoot } from "react-dom/client";
import "../index.css";

export function SharePage({ en }: { en: boolean }) {
	const t = (zh: string, english: string) => (en ? english : zh);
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
				<p role="status">{t("此分享链接暂不可用。", "This shared link is unavailable.")}</p>
			</article>
		</main>
	);
}

export function mountShare(root: HTMLElement) {
	const locale = resolveLocale(navigator.language);
	document.documentElement.lang = locale;
	document.title = locale === "en" ? "Shared with you · Yonder" : "分享内容 · Yonder";
	createRoot(root).render(<SharePage en={locale === "en"} />);
}
