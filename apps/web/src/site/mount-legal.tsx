import { createI18n, isLocale, resolveLocale } from "@yonder/ui-i18n";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { BrowserRouter } from "react-router";
import { LegalPage } from "../pages/legal-page.tsx";
import "../index.css";

function savedLocale() {
	try {
		const saved = localStorage.getItem("yonder.locale");
		if (isLocale(saved)) return saved;
	} catch {
		// Storage is optional here.
	}
	return resolveLocale(navigator.language);
}

export function mountLegal(root: HTMLElement, kind: "terms" | "privacy") {
	const locale = savedLocale();
	document.documentElement.lang = locale;
	createRoot(root).render(
		<StrictMode>
			<I18nextProvider i18n={createI18n(locale)}>
				<BrowserRouter>
					<LegalPage kind={kind} />
				</BrowserRouter>
			</I18nextProvider>
		</StrictMode>,
	);
}
