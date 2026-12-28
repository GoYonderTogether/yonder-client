import { Button } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { type RefObject, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../lib/clipboard.ts";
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

function CopyDraft({ text }: { text: string }) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState<boolean>();
	return (
		<div aria-live="polite">
			<Button variant="link" size="sm" onClick={async () => setCopied(await copyText(text, { fallback: true }))}>
				{t(copied === undefined ? "me.update.copyDraft" : copied ? "app.copied" : "landing.copyFailed")}
			</Button>
		</div>
	);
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
		const force = phase === "force";
		if (force && (!restart.sameDraft?.() || !canRestartWith(guard.current, items))) return setRestart(undefined);
		const impact = readRestartImpact(guard.current);
		if (impact.blocked) return setRestart({ ...restart, phase: "waiting", items: impact.items });
		if (!canRestartWith(guard.current, items)) return setRestart({ ...restart, phase: "confirm", items: impact.items });
		let active = true;
		const { draft, canDiscardDraft } = guard.current;
		const current = () =>
			active &&
			updater.getSnapshot().version === version &&
			guard.current.draft === draft &&
			(!force || restart.sameDraft?.() === true) &&
			canRestartWith(guard.current, items);
		const install = async () => {
			// Strict Mode may tear down this request before its first asynchronous step.
			await Promise.resolve();
			if (!active) return;
			const saved = force || (await guard.current.persist().catch(() => false));
			if (!active) return;
			if (draft !== guard.current.draft) return setRestart(undefined);
			if (!saved) {
				const sameDraft = () => guard.current.draft === draft && canDiscardDraft?.() === true;
				return setRestart({ ...restart, phase: "draftFailed", ...(sameDraft() ? { sameDraft } : {}) });
			}
			if (!current()) return setRestart(force ? undefined : { ...restart, phase: "check", items: [] });
			await updater.install(version, current);
			if (active) setRestart(undefined);
		};
		void install();
		return () => {
			active = false;
		};
	}, [guard, restart, setRestart, staged, state.version]);
	if (restart?.phase === "draftFailed" && restart.sameDraft?.()) {
		return (
			<ConfirmDialog
				compact
				open
				title={t("me.update.draftFailed")}
				body={
					<>
						{t("me.update.draftRisk")}
						{guard.current.draftText ? <CopyDraft text={guard.current.draftText} /> : null}
					</>
				}
				confirmLabel={t("me.update.forceRestart")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				tone="danger"
				onCancel={() => setRestart(undefined)}
				onConfirm={() => setRestart({ ...restart, phase: "force" })}
			/>
		);
	}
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
