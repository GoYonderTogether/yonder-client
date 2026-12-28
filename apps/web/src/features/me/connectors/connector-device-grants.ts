import {
	type ConnectorId,
	type ConnectorInstance,
	type DeviceSummary,
	supportsAppleSettingContinuation,
} from "@yonder/protocol";
import type { useConnectorActions } from "@yonder/ui-data";
import { limitedReadSkippedWrite, requiresOsPrepare } from "./connector-descriptors.ts";
import { computerCapability, type MemberDefinition, memberGrant } from "./connector-groups.ts";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

export function deviceGrantActions(
	device: DeviceSummary,
	instances: readonly ConnectorInstance[],
	localFiles: LocalFilesAdapter | undefined,
	actions: ReturnType<typeof useConnectorActions>,
	card?: { id: string; connectorId: string },
) {
	let localGrants = instances.filter((item) => item.deviceId === device.id && item.scope === "device");
	let newFileRead: string | undefined;
	async function grant(member: MemberDefinition, additional: readonly MemberDefinition[]) {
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
				localGrants = localGrants.map((item) => (item.id === saved.id ? saved : item));
			} catch (failure) {
				const restored = await actions.update
					.mutateAsync({
						id: existing.id,
						expectedRevision: saved.revision,
						capabilities: existing.capabilities,
					})
					.catch(() => undefined);
				if (restored) localGrants = localGrants.map((item) => (item.id === restored.id ? restored : item));
				throw failure;
			}
			return;
		}
		// Only catalog members reach this branch without a computer capability.
		const connectorId = capability ? "computer-control" : (member.id as ConnectorId);
		const settingCardId =
			card?.connectorId === connectorId && supportsAppleSettingContinuation(connectorId, device.platform)
				? card.id
				: undefined;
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
			if (connectorId === "local-files" && !instances.some((item) => item.id === saved.id)) newFileRead = saved.id;
		} catch (failure) {
			await Promise.allSettled([actions.remove.mutateAsync(saved.id), localFiles.revoke(saved.id, connectorId)]);
			throw failure;
		}
	}
	async function enable(member: MemberDefinition, additional: readonly MemberDefinition[] = []) {
		const includesWrite = [member, ...additional].some((m) => m.id === "computer-control");
		try {
			await grant(member, additional);
			if (includesWrite) newFileRead = undefined;
		} catch (error) {
			// Only undo the read receipt from this exact switch, never an existing or folder grant.
			if (includesWrite && newFileRead && localFiles) {
				const id = newFileRead;
				newFileRead = undefined;
				await Promise.allSettled([actions.remove.mutateAsync(id), localFiles.revoke(id, "local-files")]);
				localGrants = localGrants.filter((item) => item.id !== id);
			}
			throw error;
		}
	}
	return {
		enable,
		get grants() {
			return localGrants;
		},
		async enableAll(
			targets: readonly MemberDefinition[],
			onTarget: (id: ConnectorId | undefined) => void,
			onPrepared?: () => void,
		) {
			if (!targets.length) throw new Error("permission_denied");
			const prepared: MemberDefinition[] = [];
			let blocked: ConnectorId | undefined;
			for (const member of targets) {
				if (member.id === blocked) continue;
				if (requiresOsPrepare(member.id)) {
					onTarget(member.id);
					if (!localFiles?.prepare) throw new Error("unsupported");
					const status =
						member.id === "apple-files"
							? await localFiles.prepare(member.id, { rememberDirectory: true })
							: await localFiles.prepare(member.id);
					blocked = limitedReadSkippedWrite(member.id, status);
				}
				prepared.push(member);
			}
			onTarget(undefined);
			onPrepared?.();
			for (const member of prepared) await enable(member);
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
