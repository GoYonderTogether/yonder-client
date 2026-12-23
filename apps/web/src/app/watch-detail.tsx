import { ApiError, type useGoals, type useSchedule } from "@yonder/ui-data";
import { type SidePage, useSidePanel } from "@yonder/ui-shell";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

export const WatchDetail = createContext<{
	page: SidePage;
	visible: boolean;
	setTitle: (page: SidePage, title?: string) => void;
} | null>(null);

/** A list placeholder or restored query is not evidence that this opening still has access. */
export function useWatchDetail(
	query: ReturnType<typeof useGoals> | ReturnType<typeof useSchedule>,
	title: string | undefined,
	mutationError: unknown,
	onDeleted?: () => void,
) {
	const side = useSidePanel();
	const context = useContext(WatchDetail);
	const { page, visible, setTitle } = context ?? {};
	const { refetch } = query;
	const [verified, setVerified] = useState<SidePage>();
	const current = useRef<SidePage | undefined>(undefined);
	useLayoutEffect(() => {
		setVerified(undefined);
		if (!page || !visible) return;
		let cancelled = false;
		current.current = page;
		void refetch({ cancelRefetch: false }).then(() => {
			if (!cancelled) setVerified(page);
		});
		return () => {
			cancelled = true;
			current.current = undefined;
		};
	}, [page, visible, refetch]);
	const denied = mutationError instanceof ApiError && [401, 403, 404].includes(mutationError.status);
	const pending =
		(page && verified !== page) || query.isPlaceholderData || query.isPending || (!title && query.isFetching);
	const error = denied ? mutationError : query.error;
	const failed = denied || query.isError || query.isPaused;
	const ready = !failed && !pending && visible !== false;
	const name = ready ? title : undefined;
	useLayoutEffect(() => {
		if (!page || !setTitle) return;
		setTitle(page, name);
		return () => setTitle(page);
	}, [page, setTitle, name]);
	const deleted = () => {
		if (page && current.current !== page) return;
		const close = () => (page ? side.back(page.key) : side.close());
		if (!onDeleted) return close();
		// The list is inert until the panel closes. On a busy frame the focus
		// callback can otherwise run before React commits the asynchronous delete.
		flushSync(close);
		onDeleted();
	};
	return { ready, deleted, error, failed, pending };
}

export function WatchUnavailable({
	detail,
	proposed,
	retry,
}: {
	detail: ReturnType<typeof useWatchDetail>;
	proposed?: boolean;
	retry: () => void;
}) {
	const { t } = useTranslation();
	const { failed, error, pending } = detail;
	const message = failed
		? error instanceof ApiError
			? t(error.messageKey)
			: t("app.loadFailed")
		: pending
			? t("app.loading")
			: proposed
				? t("tasks.goalState.proposed")
				: t("errors.not_found");
	return (
		<div className="p-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">
			<p role={failed ? "alert" : "status"}>{message}</p>
			{failed || (!pending && !proposed) ? (
				<button type="button" className="mt-[var(--spacing-2)] hover:underline" onClick={retry}>
					{t("app.retry")}
				</button>
			) : null}
		</div>
	);
}
