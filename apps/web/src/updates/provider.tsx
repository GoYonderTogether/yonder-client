import { createContext, type Dispatch, type ReactNode, useContext, useMemo, useState } from "react";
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
const OfferContext = createContext<ReturnType<typeof useUpdateOffer> | null>(null);

export function UpdateProvider({ children, owner }: { children: ReactNode; owner?: string | undefined }) {
	const [restart, setRestart] = useState<Restart>();
	const updater = useMemo(() => {
		const platform = import.meta.env.VITE_YONDER_ENVIRONMENT === "internal" ? updaterPlatform() : updatePlatform();
		return platform ? createUpdater(updateDriver(platform)) : null;
	}, []);
	if (restart && (restart.updater !== updater || restart.owner !== owner)) setRestart(undefined);
	const value = useMemo(() => ({ updater, owner, restart, setRestart }), [updater, owner, restart]);
	return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function UpdateOfferProvider({
	children,
	owner,
	devicePlatform,
	offersEnabled = true,
}: {
	children: ReactNode;
	owner?: string | undefined;
	devicePlatform: string;
	offersEnabled?: boolean;
}) {
	const offerOwner = import.meta.env.VITE_YONDER_ENVIRONMENT === "internal" || !offersEnabled ? undefined : owner;
	const offer = useUpdateOffer(offerOwner, devicePlatform);
	return <OfferContext.Provider value={offer}>{children}</OfferContext.Provider>;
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
