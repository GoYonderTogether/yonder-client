import type { MeStack } from "@yonder/ui-shell";
import type { ComponentProps, ReactNode } from "react";
import { MeList } from "../features/me/index.ts";
import { SettingsRoutePage } from "./lazy-tabs.ts";
import { settingsPagePaths } from "./settings-navigation.ts";

export function frameMeStack({
	section,
	detail,
	deviceOrigin,
	channelOrigin,
	locationKey,
	standaloneLabel,
	closeLabel,
	onClose,
	defer,
	...page
}: Omit<ComponentProps<typeof SettingsRoutePage>, "path"> & {
	section: ComponentProps<typeof MeList>["current"];
	detail: string[];
	deviceOrigin: string | undefined;
	channelOrigin: string | undefined;
	locationKey: string;
	standaloneLabel?: string | undefined;
	closeLabel: string;
	onClose: () => void;
	defer: (node: ReactNode) => ReactNode;
}): MeStack {
	return {
		standaloneLabel,
		list: standaloneLabel ? null : (
			<MeList
				current={
					section === "connectors" && detail[1] === "devices" && deviceOrigin === "/me/devices" ? "devices" : section
				}
				onOpen={(id) => page.onOpen(`/me/${id}`)}
			/>
		),
		pages: settingsPagePaths(detail, channelOrigin, deviceOrigin).map((key) => ({
			key,
			content: defer(
				<SettingsRoutePage key={key.startsWith("/me/models/") ? locationKey : key} path={key} {...page} />,
			),
		})),
		onClose,
		closeLabel,
	};
}
