/** Keep the full, original name in details. Only strip a leading retry label in compact views. */
export function shortTaskTitle(title: string) {
	return title.trim().replace(/^(?:(?:重跑|rerun)\s*[:：]\s*)+/i, "") || title.trim();
}
