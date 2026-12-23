import type { ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import type { useConnectorActions } from "@yonder/ui-data";
import { computerCapability, type MemberDefinition, memberGrant } from "./connector-groups.ts";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

export function deviceGrantActions(
	device: DeviceSummary,
	instances: readonly ConnectorInstance[],
	localFiles: LocalFilesAdapter | undefined,
	actions: ReturnType<typeof useConnectorActions>,
	settingCardId?: string,
) {
	let localGrants = instances.filter((item) => item.deviceId === device.id && item.scope === "device");
	return {
		async enable(member: MemberDefinition, additional: readonly MemberDefinition[] = []) {
			if (!localFiles || !device.current || device.status !== "online") throw new Error("permission_denied");
			const capability = computerCapability(member);
			const existing = capability ? localGrants.find((item) => item.connectorId === "computer-control") : undefined;
			const capabilities = {
				fileTools: false,
				terminal: false,
				desktop: false,
				browser: false,
				...existing?.capabilities,
			};
			if (capability)
				for (const selected of [member, ...additional]) {
					const key = computerCapability(selected);
					if (key) capabilities[key] = true;
				}
			if (
				capabilities.fileTools &&
				!existing?.capabilities.fileTools &&
				!localGrants.some((item) => item.connectorId === "local-files")
			)
				throw new Error("permission_denied");
			if (existing && capability) {
				const saved = await actions.update.mutateAsync({
					id: existing.id,
					expectedRevision: existing.revision,
					capabilities,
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
				...(settingCardId ? { settingCardId } : {}),
				capabilities,
			});
			try {
				await localFiles.authorize(saved);
				localGrants.push(saved);
			} catch (failure) {
				await Promise.allSettled([actions.remove.mutateAsync(saved.id), localFiles.revoke(saved.id, connectorId)]);
				throw failure;
			}
		},
		async disable(member: MemberDefinition) {
			// A chat request can add a second record for the same capability.
			const matches = localGrants.filter((grant) => memberGrant(member, [grant]));
			const capability = computerCapability(member);
			const changes = await Promise.allSettled(
				matches.map(async (grant) => {
					const remaining = capability ? { ...grant.capabilities, [capability]: false } : undefined;
					if (remaining && Object.values(remaining).some(Boolean)) {
						const saved = await actions.update.mutateAsync({
							id: grant.id,
							expectedRevision: grant.revision,
							capabilities: remaining,
						});
						if (device.current && localFiles) await localFiles.authorize(saved);
						localGrants = localGrants.map((item) => (item.id === grant.id ? saved : item));
						return;
					}
					const local =
						device.current && localFiles ? localFiles.revoke(grant.id, grant.connectorId) : Promise.resolve();
					const results = await Promise.allSettled([local, actions.remove.mutateAsync(grant.id)]);
					if (results.some((result) => result.status === "rejected")) throw new Error("disconnect_failed");
					localGrants = localGrants.filter((item) => item.id !== grant.id);
				}),
			);
			if (changes.some((result) => result.status === "rejected")) throw new Error("disconnect_failed");
		},
	};
}
