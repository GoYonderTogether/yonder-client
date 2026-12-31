import { Avatar } from "@yonder/ui-components";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { COMPLETION_PAGE_SIZE } from "./tokens.ts";
import type { useComposerCompletion } from "./use-composer-completion.ts";
import "./completion.css";

export function CompletionPopup({ completion }: { completion: ReturnType<typeof useComposerCompletion> }) {
	const { t } = useTranslation();
	useLayoutEffect(() => {
		const popup = completion.popup.current;
		if (!popup || !completion.token) return;
		const viewport = window.visualViewport;
		const resize = () =>
			popup.style.setProperty("--completion-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
		resize();
		viewport?.addEventListener("resize", resize);
		return () => viewport?.removeEventListener("resize", resize);
	}, [completion.popup, completion.token]);
	useLayoutEffect(() => {
		if (completion.token)
			document.getElementById(`${completion.id}-${completion.active}`)?.scrollIntoView?.({ block: "nearest" });
	}, [completion.active, completion.id, completion.token]);
	if (!completion.token) return null;
	const { matches, active, page, id } = completion;
	const pages = Math.ceil(matches.length / COMPLETION_PAGE_SIZE);
	return (
		<div className="composer-completion glass-sheet" ref={completion.popup}>
			<div className="composer-completion-heading">
				{t(completion.token.prefix === "@" ? "completion.members" : "completion.commands")}
			</div>
			<div id={id} role="listbox" aria-label={t("completion.suggestions")}>
				{matches.slice(page * COMPLETION_PAGE_SIZE, (page + 1) * COMPLETION_PAGE_SIZE).map((item, offset) => {
					const index = page * COMPLETION_PAGE_SIZE + offset;
					return (
						<button
							key={item.id}
							id={`${id}-${index}`}
							type="button"
							role="option"
							tabIndex={-1}
							aria-selected={index === active}
							onPointerDown={(event) => event.preventDefault()}
							onClick={() => completion.accept(item)}
						>
							<span className="composer-completion-name">
								{item.kind === "member" ? (
									<Avatar memberId={item.id} name={item.name} src={item.avatarUrl} kind={item.memberKind} size={24} />
								) : null}
								<span>{item.name}</span>
								<small>
									{t(
										item.kind === "command"
											? "completion.command"
											: item.memberKind === "bot"
												? "completion.bot"
												: "completion.contact",
									)}
								</small>
							</span>
							{item.description ? <span className="composer-completion-description">{item.description}</span> : null}
						</button>
					);
				})}
			</div>
			{!matches.length ? <p role="status">{t("completion.noSuggestions")}</p> : null}
			<div className="composer-completion-footer">
				<span>{t("completion.acceptHint")}</span>
				{pages > 1 ? (
					<span className="composer-completion-pagination">
						<button
							type="button"
							tabIndex={-1}
							aria-label={t("completion.previousPage")}
							disabled={page === 0}
							onPointerDown={(event) => event.preventDefault()}
							onClick={() => completion.setPage(-1)}
						>
							<ChevronLeft size={14} aria-hidden />
						</button>
						<span>{t("completion.page", { current: page + 1, total: pages })}</span>
						<button
							type="button"
							tabIndex={-1}
							aria-label={t("completion.nextPage")}
							disabled={page === pages - 1}
							onPointerDown={(event) => event.preventDefault()}
							onClick={() => completion.setPage(1)}
						>
							<ChevronRight size={14} aria-hidden />
						</button>
					</span>
				) : null}
			</div>
		</div>
	);
}
