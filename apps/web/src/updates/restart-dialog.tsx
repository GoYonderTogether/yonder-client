import { ConfirmDialog } from "@yonder/ui-shell";
import { type RefObject, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { canRestartWith, type DeviceUpdateGuard, readRestartImpact } from "./device-update-runtime.ts";
import { useUpdateSession } from "./provider.tsx";
import type { UpdateState } from "./state.ts";

function desktopUpdateFailureKey(issue: UpdateState["installIssue"]) {
	switch (issue) {
		case "offer":
			return "me.update.offerFailed";
		case "recording":
			return "me.update.recordingFailed";
		case "restart":
			return "me.update.restartFailed";
		default:
			return "me.update.desktopInstallFailed";
	}
}

export function canRestart(state: UpdateState) {
	return state.status === "ready" || (state.status === "error" && state.error === "install");
}

export function useRestartAction(state: UpdateState) {
	const { t } = useTranslation();
	const { owner, updater, restart, setRestart } = useUpdateSession();
	const waiting = restart?.phase === "waiting";
	const busy = state.status === "installing" || (!!restart && !waiting && restart.phase !== "draftFailed");
	const failed = state.error === "install" || restart?.phase === "draftFailed";
	let message: string | undefined;
	if (waiting) {
		const names = restart.items
			.filter((item) => item.recovery === "wait")
			.map((item) =>
				item.botName
					? t("me.update.botTask", { bot: item.botName, title: item.title })
					: t(item.kind === "background" ? "me.update.backgroundTask" : "me.update.localTask", { title: item.title }),
			);
		message = names.length ? [t("me.update.waitForTask"), ...names].join("\n") : t("me.update.waitForIdle");
	} else if (busy) message = t("me.update.installing");
	else if (restart?.phase === "draftFailed") message = t("me.update.draftFailed");
	else if (state.error === "install") message = t(desktopUpdateFailureKey(state.installIssue));
	const action = waiting ? t("app.cancel") : failed ? t("app.retry") : undefined;
	function run() {
		if (!updater || !state.version || busy) return;
		setRestart(waiting ? undefined : { updater, owner, version: state.version, phase: "check", items: [] });
	}
	return { busy, waiting, failed, message, action, run };
}

export function useRestartDialog(state: UpdateState, guard: RefObject<DeviceUpdateGuard>) {
	const { t } = useTranslation();
	const { restart, setRestart } = useUpdateSession();
	const staged = canRestart(state) || state.status === "installing";
	useLayoutEffect(() => {
		if (!restart) return;
		const { updater, version, phase, items } = restart;
		if (!staged || version !== state.version) return setRestart(undefined);
		if (phase === "draftFailed" || phase === "confirm") return;
		if (phase === "waiting") {
			const timer = setTimeout(() => setRestart({ ...restart, phase: "check", items: [] }), 1000);
			return () => clearTimeout(timer);
		}
		const impact = readRestartImpact(guard.current);
		if (impact.blocked) return setRestart({ ...restart, phase: "waiting", items: impact.items });
		if (!canRestartWith(guard.current, items)) return setRestart({ ...restart, phase: "confirm", items: impact.items });
		let active = true;
		const draft = guard.current.draft;
		const current = () =>
			active &&
			updater.getSnapshot().version === version &&
			guard.current.draft === draft &&
			canRestartWith(guard.current, items);
		const install = async () => {
			// Strict Mode may tear down this request before its first asynchronous step.
			await Promise.resolve();
			if (!active) return;
			const saved = await guard.current.persist().catch(() => false);
			if (!active) return;
			if (!saved || draft !== guard.current.draft) return setRestart({ ...restart, phase: "draftFailed" });
			if (!current()) return setRestart({ ...restart, phase: "check", items: [] });
			await updater.install(version, current);
			if (active) setRestart(undefined);
		};
		void install();
		return () => {
			active = false;
		};
	}, [guard, restart, setRestart, staged, state.version]);
	if (restart?.phase !== "confirm") return null;
	return (
		<ConfirmDialog
			compact
			open
			title={t("me.update.restartTitle")}
			body={restart.items.map((item) => (
				<span className="block text-balance" key={item.id}>
					{t("me.update.restartRecording", { title: item.title })}
				</span>
			))}
			confirmLabel={t("me.update.restart")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			tone="primary"
			onCancel={() => setRestart(undefined)}
			onConfirm={() => setRestart({ ...restart, phase: "saving" })}
		/>
	);
}
