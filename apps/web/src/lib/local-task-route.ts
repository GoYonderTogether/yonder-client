export const NEW_LOCAL_TASK = "local-new";

export function isLocalTaskId(id: string | null): boolean {
	return id === NEW_LOCAL_TASK || Boolean(id && /^local-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id));
}
