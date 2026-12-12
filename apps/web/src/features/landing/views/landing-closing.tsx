import { Logo } from "@yonder/ui-components";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { DownloadList, type DownloadListProps } from "./download-view.tsx";
import { HeadingText } from "./landing-phrase.tsx";

/**
 * The close: the real mark drawn stroke by stroke, filled, then the download action.
 * Each path's own length is measured at runtime so the draw follows the logo's true geometry.
 */
export function ClosingSection(props: DownloadListProps) {
	const { t } = useTranslation();
	const mark = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const element = mark.current;
		if (!element) return;
		for (const path of element.querySelectorAll<SVGPathElement>("path")) {
			const length = typeof path.getTotalLength === "function" ? path.getTotalLength() : 0;
			if (length > 0) path.style.setProperty("--len", length.toFixed(1));
		}
	}, []);

	return (
		<section id="get" className="lp-closing" aria-labelledby="lp-get-title">
			<div className="lp-container lp-closing-inner" data-reveal>
				<div ref={mark} className="lp-mark" aria-hidden="true">
					<Logo size={112} fit="text" />
				</div>
				<h2 id="lp-get-title">
					<HeadingText text={t("landingPage.closing.title")} />
				</h2>
				<p className="lp-closing-lead">{t(props.connectDevice ? "landing.deviceGuide" : "landingPage.closing.lead")}</p>
				<DownloadList {...props} webUrl="/sign-in" />
			</div>
		</section>
	);
}
