/** One per session. A lost receipt can replay an already completed operation.
 * Keep only its ID until the original deadline. In-flight work is tracked separately. */
export function commandReplayGuard() {
	const seen = new Map<string, number>();
	return (id: string, expiresAt: number) => {
		const now = Date.now();
		for (const [key, deadline] of seen) if (deadline <= now) seen.delete(key);
		if (seen.has(id)) return false;
		if (Number.isFinite(expiresAt) && expiresAt > now) seen.set(id, expiresAt);
		return true;
	};
}
