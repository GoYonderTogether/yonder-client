import { ArrowDown } from "lucide-react";
import { useTranslation } from "react-i18next";

/** The node an event leads to, on another day. */
export interface NextTarget {
	id: string;
	title: string;
}

export function NextArrow({ target }: { target: NextTarget }) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			className="tl-next"
			aria-label={`${t("memory.nextNode")}: ${target.title}`}
			onClick={() =>
				document.getElementById(`memory-entry-${target.id}`)?.scrollIntoView({
					block: "center",
					behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
				})
			}
		>
			<ArrowDown className="size-[var(--icon-sm)]" aria-hidden />
			<span className="tl-next-tip">{target.title}</span>
		</button>
	);
}
