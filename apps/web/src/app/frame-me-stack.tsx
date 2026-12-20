import type { MeStack } from "@yonder/ui-shell";
import type { ComponentProps, ReactNode } from "react";
import { MeList } from "../features/me/index.ts";
import { SettingsRoutePage } from "./lazy-tabs.ts";
import { settingsPagePaths } from "./settings-navigation.ts";

export function frameMeStack({
	section,
	detail,
	channelOrigin,
	locationKey,
	closeLabel,
	onClose,
	defer,
	...page
}: Omit<ComponentProps<typeof SettingsRoutePage>, "path"> & {
	section: ComponentProps<typeof MeList>["current"];
	detail: string[];
	channelOrigin: string | undefined;
	locationKey: string;
	closeLabel: string;
	onClose: () => void;
	defer: (node: ReactNode) => ReactNode;
}): MeStack {
	return {
		list: <MeList current={section} onOpen={(id) => page.onOpen(id === "my-assets" ? "/my-assets" : `/me/${id}`)} />,
		pages: settingsPagePaths(detail, channelOrigin).map((key) => ({
			key,
			content: defer(
				<SettingsRoutePage key={key.startsWith("/me/models/") ? locationKey : key} path={key} {...page} />,
			),
		})),
		onClose,
		closeLabel,
	};
}
