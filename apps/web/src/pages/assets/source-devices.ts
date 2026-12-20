import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import type { Distribution } from "./coverage.tsx";

// A grant name may contain an entire folder path. Only show the kind of material it can read.
const sources: Partial<Record<ConnectorInstance["connectorId"], [string, DeviceSummary["platform"][]]>> = {
	"local-files": ["文件", ["macos", "windows", "linux"]],
	"apple-photos": ["相册", ["macos", "ios"]],
	"apple-calendar": ["日历", ["macos", "ios"]],
	"apple-contacts": ["通讯录", ["macos", "ios"]],
	"apple-reminders": ["提醒事项", ["macos", "ios"]],
	"apple-notes": ["备忘录", ["macos"]],
	"apple-mail": ["邮件", ["macos"]],
	"apple-voice-memos": ["语音备忘录", ["macos"]],
	"android-calendar": ["日历", ["android"]],
	"android-contacts": ["通讯录", ["android"]],
	"android-files": ["文件", ["android"]],
	"android-sms": ["短信", ["android"]],
};

const simulated =
	/模拟器|测试(?:机|设备|手机|电脑|实例)|(?:^|[^a-z0-9])(?:simulator|emulator|sdk_gphone\w*|e2e|test|fixture)(?![a-z0-9])/iu;

function deviceName(device: DeviceSummary) {
	for (const label of [device.remark?.trim(), device.name.trim()]) {
		if (label && !/[/\\]/u.test(label)) return label;
	}
	return device.platform === "android" || device.platform === "ios" ? "手机" : "电脑";
}

export function sourceDevices(
	devices: readonly DeviceSummary[],
	grants: readonly ConnectorInstance[],
	stats?: Distribution,
) {
	// The active device list is authoritative. An offline grant can outlive a signed-out installation.
	const rows = devices.flatMap((device) => {
		const { id, platform } = device;
		if (platform === "web" || platform === "miniprogram") return [];
		const indexed = stats?.devices.get(id);
		const count = indexed?.count ?? 0;
		if (!count && (simulated.test(device.name) || simulated.test(device.remark ?? ""))) return [];
		const labels = new Set<string>();
		const ready = new Set<string>();
		for (const grant of grants) {
			if (grant.deviceId !== id || (grant.scope !== "device" && grant.connectorId !== "local-files")) continue;
			const source = sources[grant.connectorId];
			if (!source?.[1].includes(platform)) continue;
			labels.add(source[0]);
			if (device.status === "online" && grant.status === "online") ready.add(source[0]);
		}
		if (!count && !labels.size) return [];
		return [
			{
				id,
				name: deviceName(device),
				platform,
				count,
				sources: [...labels],
				online: ready.size > 0,
				readyCount: ready.size,
				years: [...(indexed?.years ?? [])].map(Number).sort((a, b) => a - b),
			},
		];
	});
	return rows
		.sort(
			(a, b) =>
				b.count - a.count ||
				b.readyCount - a.readyCount ||
				b.sources.length - a.sources.length ||
				a.id.localeCompare(b.id),
		)
		.map(({ readyCount: _, ...device }) => device);
}
