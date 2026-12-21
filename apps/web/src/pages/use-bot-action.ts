import type { Message, Run } from "@yonder/protocol";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { ListeningConversationContext } from "../features/meetings/pending-recordings.ts";
import type { BotAction } from "./bot-motion.tsx";

export interface BotActivity {
	status: "processing" | "typing" | undefined;
	run: Run | undefined;
	items: readonly Pick<Message, "id" | "run" | "questionCard" | "recalled">[] | undefined;
	visible: boolean;
}

function liveAction({ status, run, items }: BotActivity, parallel: boolean): BotAction {
	if (status === "typing") return "typing";
	const latest = items?.at(-1);
	if (run?.status === "running" && !latest?.recalled && latest?.questionCard?.state === "waiting") return "confirm";
	if (parallel) return "parallel";
	if (run?.status === "running") {
		// Use only the latest structured activity. Don't classify localized or model-written text.
		const step = run.activity?.at(-1);
		if (step && (!run.current || step.label === run.current.label)) {
			if (step.sources?.length) return "search";
			if (step.memorySources?.length) return "memory";
			if (step.ref) return step.ref.kind === "schedule" ? "schedule" : "organize";
		}
		return "working";
	}
	if (status === "processing") return "working";
	return run?.status === "queued" ? "waiting" : "idle";
}

function working(action: BotAction) {
	return ["working", "waiting", "typing", "parallel", "search", "memory", "schedule", "organize"].includes(action);
}

const endPose: Partial<Record<Run["status"], BotAction>> = { completed: "done", failed: "failed", cancelled: "paused" };

/** Hold only the visible gesture. Live status and controls never wait for animation. */
export function useBotAction(conversationId: string, activity: BotActivity, parallel = false): BotAction {
	const { run, items, visible } = activity;
	const listening = useContext(ListeningConversationContext) === conversationId;
	const requested = !visible ? "idle" : listening ? "listening" : liveAction(activity, parallel);
	const [action, setAction] = useState(requested);
	const shown = useRef({ conversationId, action, since: -1 });
	const previous = useRef<Run | undefined>(undefined);
	const gap = useRef<number | undefined>(undefined);
	useLayoutEffect(() => {
		const now = performance.now();
		const current = shown.current;
		const reset = current.conversationId !== conversationId || !visible || current.since < 0;
		const show = (next: BotAction) => {
			shown.current = { conversationId, action: next, since: performance.now() };
			gap.current = undefined;
			setAction(next);
		};
		const last = previous.current;
		previous.current = visible && !listening ? run : undefined;
		if (reset) return show(requested);
		const elapsed = now - current.since;
		let delay = 0;
		if (requested === "idle") {
			const settled = last && items?.find(({ id }) => id === last.messageId)?.run;
			const end = last && settled?.id === last.id && last.conversationId === conversationId && endPose[settled.status];
			if (end) {
				show(end);
				delay = 1600;
			} else if (working(current.action)) {
				// Bridge a brief gap between snapshots, without losing a late terminal event.
				previous.current = last;
				gap.current ??= now;
				delay = 240 - (now - gap.current);
			} else if (current.action === "done" || current.action === "failed" || current.action === "paused") {
				delay = 1600 - elapsed;
			}
		} else {
			gap.current = undefined;
			if (working(current.action) && working(requested)) delay = 2000 - elapsed;
		}
		if (current.action === requested) return;
		// A changed request cancels the old timer, never queue intermediate poses.
		const apply = () => {
			if (requested === "idle") previous.current = undefined;
			show(requested);
		};
		if (delay <= 0) return apply();
		const timer = setTimeout(apply, Math.ceil(delay));
		return () => clearTimeout(timer);
	}, [conversationId, requested, visible, listening, run, items]);
	return action;
}
