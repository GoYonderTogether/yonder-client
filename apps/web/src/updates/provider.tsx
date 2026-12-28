import { useUpdateChannel } from "@yonder/ui-data";
import { createContext, type Dispatch, type ReactNode, useContext, useMemo, useState } from "react";
import { NATIVE_BUILD_CHANNEL } from "../lib/config.ts";
import type { RestartItem } from "./device-update.ts";
import { updateDriver, updatePlatform, updaterPlatform } from "./drivers.ts";
import { createUpdater, type Updater } from "./state.ts";
import { useUpdateOffer } from "./update-offer.ts";

type Restart = {
	updater: Updater;
	version: string;
	owner: string | undefined;
	phase: "check" | "waiting" | "confirm" | "saving" | "draftFailed" | "force";
	sameDraft?: () => boolean;
	items: RestartItem[];
};
const UpdateContext = createContext<{
	updater: Updater | null;
	owner: string | undefined;
	restart: Restart | undefined;
	setRestart: Dispatch<Restart | undefined>;
}>({ updater: null, owner: undefined, restart: undefined, setRestart: () => {} });
const ChannelContext = createContext<ReturnType<typeof useUpdateChannel> | null>(null);
const OfferContext = createContext<ReturnType<typeof useUpdateOffer> | null>(null);

export function UpdateProvider({ children, owner }: { children: ReactNode; owner?: string | undefined }) {
	const [restart, setRestart] = useState<Restart>();
	const settings = useUpdateSettings();
	const readOffer = useOfferedUpdate()?.readOffer;
	const channel = settings?.state.data?.channel;
	const remote = NATIVE_BUILD_CHANNEL === "beta" || channel === "beta" ? readOffer : undefined;
	const updater = useMemo(() => {
		const platform = import.meta.env.VITE_YONDER_ENVIRONMENT === "internal" ? updaterPlatform() : updatePlatform();
		return platform ? createUpdater(updateDriver(platform, remote)) : null;
	}, [remote]);
	if (restart && (restart.updater !== updater || restart.owner !== owner)) setRestart(undefined);
	const value = useMemo(() => ({ updater, owner, restart, setRestart }), [updater, owner, restart]);
	return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function UpdateOfferProvider({
	children,
	owner,
	devicePlatform,
	activePreview = false,
	offersEnabled = true,
}: {
	children: ReactNode;
	owner?: string | undefined;
	devicePlatform: string;
	activePreview?: boolean;
	offersEnabled?: boolean;
}) {
	const preview = activePreview || NATIVE_BUILD_CHANNEL === "beta";
	const channelOwner = import.meta.env.VITE_YONDER_ENVIRONMENT === "internal" ? undefined : owner;
	const settings = useUpdateChannel(channelOwner, preview);
	const channel = settings.state.data?.channel;
	const offer = useUpdateOffer(
		offersEnabled && (!preview || channel) ? channelOwner : undefined,
		devicePlatform,
		channel ?? "stable",
	);
	return (
		<ChannelContext.Provider value={settings}>
			<OfferContext.Provider value={offer}>{children}</OfferContext.Provider>
		</ChannelContext.Provider>
	);
}

export function useUpdateSession() {
	return useContext(UpdateContext);
}

export function useUpdater() {
	return useUpdateSession().updater;
}

export function useOfferedUpdate() {
	return useContext(OfferContext);
}

export function useUpdateSettings() {
	return useContext(ChannelContext);
}
