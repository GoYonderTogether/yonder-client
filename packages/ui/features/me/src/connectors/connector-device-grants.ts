import type { ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import type { useConnectorActions } from "@yonder/ui-data";
import { computerCapability, type MemberDefinition, memberGrant } from "./connector-groups.ts";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

export function deviceGrantActions(
	device: DeviceSummary,
	instances: readonly ConnectorInstance[],
	localFiles: LocalFilesAdapter | undefined,
	actions: ReturnType<typeof useConnectorActions>,
) {
	return {
		async enable(member: MemberDefinition) {
			if (!localFiles) throw new Error("permission_denied");
			const capability = computerCapability(member);
			const existing = capability
				? instances.find((item) => item.connectorId === "computer-control" && item.scope === "device")
				: undefined;
			if (existing && capability) {
				const saved = await actions.update.mutateAsync({
					id: existing.id,
					expectedRevision: existing.revision,
					capabilities: { ...existing.capabilities, [capability]: true },
				});
				try {
					await localFiles.authorize(saved);
				} catch (failure) {
					await actions.update
						.mutateAsync({
							id: existing.id,
							expectedRevision: saved.revision,
							capabilities: existing.capabilities,
						})
						.catch(() => {});
					throw failure;
				}
				return;
			}
			// Only catalog members reach this branch without a computer capability.
			const connectorId = capability ? "computer-control" : (member.id as ConnectorId);
			const saved = await actions.create.mutateAsync({
				connectorId,
				deviceId: device.id,
				name: device.name,
				scope: "device",
				capabilities: {
					fileTools: capability === "fileTools",
					terminal: capability === "terminal",
					desktop: capability === "desktop",
					browser: capability === "browser",
				},
			});
			try {
				await localFiles.authorize(saved);
			} catch (failure) {
				await Promise.allSettled([actions.remove.mutateAsync(saved.id), localFiles.revoke(saved.id, connectorId)]);
				throw failure;
			}
		},
		async disable(member: MemberDefinition) {
			const grant = memberGrant(member, instances);
			if (!grant) return;
			const capability = computerCapability(member);
			const remaining = capability ? { ...grant.capabilities, [capability]: false } : undefined;
			if (remaining && Object.values(remaining).some(Boolean)) {
				const saved = await actions.update.mutateAsync({
					id: grant.id,
					expectedRevision: grant.revision,
					capabilities: remaining,
				});
				if (device.current && localFiles) await localFiles.authorize(saved);
				return;
			}
			const local = device.current && localFiles ? localFiles.revoke(grant.id, grant.connectorId) : Promise.resolve();
			const results = await Promise.allSettled([local, actions.remove.mutateAsync(grant.id)]);
			if (results.some((result) => result.status === "rejected")) throw new Error("disconnect_failed");
		},
	};
}
