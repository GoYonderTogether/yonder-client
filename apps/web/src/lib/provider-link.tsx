import { ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { webPreviewUrl } from "./document-navigation.ts";
import { isTauri } from "./keychain.ts";

// Provider sign-in belongs in the system browser. Keep the setup sheet open for the return trip.
export async function openProviderLink(url: string): Promise<void> {
	if (webPreviewUrl(url)?.protocol !== "https:") throw new Error("invalid_provider_url");
	if (isTauri()) {
		const { invoke } = await import("@tauri-apps/api/core");
		await invoke("open_external_link", { url });
	} else window.open(url, "_blank", "noopener,noreferrer");
}

export function ProviderLink({ href, children }: { href: string; children: ReactNode }) {
	const { t } = useTranslation();
	const [failed, setFailed] = useState(false);
	if (webPreviewUrl(href)?.protocol !== "https:") return null;
	return (
		<>
			<a
				href={href}
				target="_blank"
				rel="noopener noreferrer"
				className="font-medium text-[var(--color-accent-text)] hover:underline"
				onClick={(event) => {
					event.preventDefault();
					setFailed(false);
					void openProviderLink(href).catch(() => setFailed(true));
				}}
			>
				{children} <ExternalLink aria-hidden size={14} className="inline" />
			</a>
			{failed ? (
				<span role="alert" className="block text-caption text-[var(--color-danger)]">
					{t("nav.openInBrowserFailed")}
				</span>
			) : null}
		</>
	);
}
