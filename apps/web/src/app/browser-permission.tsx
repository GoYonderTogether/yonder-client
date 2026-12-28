import { Button } from "@yonder/ui-components";
import { Overlay } from "@yonder/ui-shell";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { invokeLocalFiles } from "../lib/local-files.ts";

type Session = { id: string; engine: "chrome" | "edge"; pendingOrigin?: string | null };
type Snapshot = { sessions: Session[] };

export function BrowserPermission() {
	const [sessions, setSessions] = useState<Session[]>([]);
	useEffect(() => {
		let active = true;
		let updated = false;
		let stop: (() => void) | undefined;
		function receive({ sessions }: Snapshot) {
			if (active) setSessions(sessions.filter((s) => s.engine === "chrome" || s.engine === "edge"));
		}
		void import("@tauri-apps/api/event")
			.then(async ({ listen }) => {
				if (!active) return;
				const unlisten = await listen<Snapshot>("desktop:task-browser-state", ({ payload }) => {
					updated = true;
					receive(payload);
				});
				if (!active) return unlisten();
				stop = unlisten;
				const initial = await invokeLocalFiles<Snapshot>("task_browser_state");
				if (!updated) receive(initial);
			})
			.catch(() => undefined);
		return () => {
			active = false;
			stop?.();
		};
	}, []);
	const pending = sessions.find((s) => s.pendingOrigin);
	if (pending) return <BrowserControl key={JSON.stringify([pending.id, pending.pendingOrigin])} session={pending} />;
	if (!sessions.length) return null;
	return (
		<div className="fixed bottom-4 start-4 z-[var(--z-dock)] flex flex-col gap-2">
			{sessions.map((session) => (
				<BrowserControl key={session.id} session={session} />
			))}
		</div>
	);
}
function BrowserControl({ session }: { session: Session }) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(false);
	const { id: sessionId, pendingOrigin: origin } = session;
	const name = session.engine === "chrome" ? "Chrome" : "Edge";
	async function answer(approved: boolean) {
		if (busy) return;
		setBusy(true);
		setError(false);
		try {
			if (origin) await invokeLocalFiles("task_browser_approve_origin", { sessionId, origin, approved });
			else await invokeLocalFiles("task_browser_stop", { sessionId });
		} catch {
			setError(true);
			setBusy(false);
		}
	}
	const warning = error ? (
		<p role="alert" className="text-caption text-[var(--color-danger)]">
			{t("nav.browserActionFailed")}
		</p>
	) : null;
	if (!origin)
		return (
			<div className="rounded-[var(--radius-control)] bg-[var(--color-bg-card)] shadow-[var(--shadow-floating-card)]">
				<Button disabled={busy} onClick={() => void answer(false)}>
					{t("nav.browserStop", { name })}
				</Button>
				{warning}
			</div>
		);
	return (
		<Overlay
			open
			mode="wide"
			size="alert"
			title={t("nav.browserAccess", { name })}
			onClose={() => void answer(false)}
			closeLabel={t("app.close")}
		>
			<div className="flex flex-col gap-4 px-5 pb-5">
				<bdi dir="ltr" className="text-body break-all">
					{origin}
				</bdi>
				{warning}
				<div className="flex justify-end gap-2">
					<Button disabled={busy} onClick={() => void answer(false)}>
						{t("nav.browserDeny")}
					</Button>
					<Button variant="primary" disabled={busy} onClick={() => void answer(true)}>
						{t("nav.browserGrantOnce")}
					</Button>
				</div>
			</div>
		</Overlay>
	);
}
