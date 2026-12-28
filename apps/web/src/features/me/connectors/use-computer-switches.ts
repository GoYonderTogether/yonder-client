import { useRef, useState } from "react";
import type { deviceGrantActions } from "./connector-device-grants.ts";
import { computerCapability, type MemberDefinition, memberGrant } from "./connector-groups.ts";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

type Writer = ReturnType<typeof deviceGrantActions>;
type Change = { on: boolean; targets: readonly MemberDefinition[] };
type Batch = {
	writer: Writer;
	queue: Map<string, Change>;
	release: Map<string, () => void>;
	running: boolean;
	version: number;
};

// The switch and the local tool gate respond immediately. A tap followed by its inverse
// in the same short window never creates or revokes a grant.
const COALESCE_MS = 120;

/** The four controls share a revision, not consent. Serialize writes on a single device,
 * keeping the last intent for each control and carrying the latest receipt to the next write.
 * The owning component is keyed by device ID. Closing it must not cancel a revocation. */
export function useComputerSwitches(
	writer: Writer,
	local: LocalFilesAdapter | undefined,
	refresh: () => Promise<unknown>,
) {
	const batch = useRef<Batch | null>(null);
	const [pending, setPending] = useState<Record<string, Change>>({});
	const [errors, setErrors] = useState<Record<string, string>>({});

	async function drain(active: Batch) {
		const { writer, queue } = active;
		let changed = false;
		try {
			for (const [id, change] of queue) {
				queue.delete(id);
				const { targets, on } = change;
				const granted = targets.some((member) => memberGrant(member, writer.grants));
				if (granted === on) continue;
				changed = true;
				try {
					// File read must be established before file tools, and removed last.
					if (on) {
						for (const member of targets) await writer.enable(member);
					} else {
						for (const member of [...targets].reverse()) await writer.disable(member);
					}
				} catch {
					if (queue.has(id)) continue;
					setErrors((old) => ({ ...old, [id]: on ? "connectors.connectFailed" : "connectors.disconnectFailed" }));
					setPending((old) => {
						const next = { ...old };
						delete next[id];
						return next;
					});
				}
			}
		} finally {
			for (const release of active.release.values()) release();
			active.release.clear();
			active.running = false;
			const version = active.version;
			if (changed) await Promise.resolve(refresh()).catch(() => {});
			if (batch.current === active && version === active.version) {
				batch.current = null;
				setPending({});
			}
		}
	}

	function change(id: string, targets: readonly MemberDefinition[], on: boolean) {
		batch.current ??= {
			writer,
			queue: new Map<string, Change>(),
			release: new Map(),
			running: false,
			version: 0,
		};
		const active = batch.current;
		// Scope by capability, including any grant whose creation is still in flight.
		if (!on && local?.suspend && !active.release.has(id)) {
			const capability = (targets[0] && computerCapability(targets[0])) ?? "fileTools";
			active.release.set(id, local.suspend(capability));
		}
		const intent = { targets, on };
		active.version++;
		active.queue.set(id, intent);
		setPending((old) => ({ ...old, [id]: intent }));
		setErrors((old) => ({ ...old, [id]: "" }));
		if (!active.running) {
			active.running = true;
			setTimeout(() => void drain(active), COALESCE_MS);
		}
	}
	return { pending, errors, change };
}
