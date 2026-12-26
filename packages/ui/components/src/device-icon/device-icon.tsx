import type { DeviceInfo } from "@yonder/protocol";
import { Globe, Laptop, type LucideIcon, MessageCircle, Monitor, Smartphone } from "lucide-react";

export const DEVICE_PLATFORM_ICONS = {
	macos: Laptop,
	windows: Monitor,
	linux: Monitor,
	android: Smartphone,
	ios: Smartphone,
	web: Globe,
	miniprogram: MessageCircle,
} satisfies Record<DeviceInfo["platform"], LucideIcon>;

export function DeviceIcon({
	platform,
	className = "size-[var(--icon-sm)] shrink-0 text-[var(--color-text-secondary)]",
}: {
	platform: string;
	className?: string;
}) {
	const Icon = Object.hasOwn(DEVICE_PLATFORM_ICONS, platform)
		? DEVICE_PLATFORM_ICONS[platform as keyof typeof DEVICE_PLATFORM_ICONS]
		: Monitor;
	return <Icon aria-hidden className={className} />;
}
