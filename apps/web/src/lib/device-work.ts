import type { LocalFilesContext } from "./local-files.ts";

type Work = {
	context: LocalFilesContext;
	id: string;
	title: string | undefined;
	botName?: string | undefined;
};

const active = new Map<symbol, Work | undefined>();

export function beginDeviceWork(details?: Work) {
	const work = Symbol();
	active.set(work, details);
	return () => active.delete(work);
}

export const hasDeviceWork = () => active.size > 0;

// Unattributed work still blocks restart. Never show another session's labels.
export function deviceWorkForUpdate(context?: LocalFilesContext | null) {
	return [...active.values()].flatMap((work) =>
		work?.title?.trim() &&
		context &&
		work.context.ownerId === context.ownerId &&
		work.context.deviceId === context.deviceId &&
		work.context.sessionId === context.sessionId
			? [{ id: work.id, title: work.title, ...(work.botName ? { botName: work.botName } : {}) }]
			: [],
	);
}
