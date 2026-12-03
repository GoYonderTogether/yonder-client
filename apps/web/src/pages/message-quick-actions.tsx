import type { MessageMenuItem } from "./message-menu.tsx";
import "./message-quick-actions.css";

/** Uses the same handlers as the context menu, omitting commands unavailable for this message. */
export function messageQuickActions(rows: readonly MessageMenuItem[] | undefined) {
	return rows?.filter(({ id }) => id === "copy" || id === "quote" || id === "forward") ?? [];
}

export function MessageQuickActions({ items }: { items: readonly MessageMenuItem[] }) {
	return (
		<div data-message-quick-actions className="message-quick-actions">
			{items.map(({ id, label, icon, run }) => (
				<button key={id} type="button" aria-label={label} className="message-quick-action" onClick={run}>
					{icon}
					<span aria-hidden="true" className="message-quick-action-tip">
						{label}
					</span>
				</button>
			))}
		</div>
	);
}
