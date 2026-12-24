import { useData, useMe } from "@yonder/ui-data";
import { lazy, type ReactNode, useState } from "react";
import { useLocation } from "react-router";
import { defaultMessagePath } from "../../lib/default-message-path.ts";
import { appleResourcesSupported } from "../../lib/local-files.ts";
import { Splash } from "../splash.tsx";
import { deviceWelcomeKey } from "./device-welcome-key.ts";

const Welcome = lazy(() => import("./setup-page.tsx").then((m) => ({ default: m.DeviceWelcome })));

// Both sign-in flows and restored sessions enter the same protected home route.
// Keep the frame mounted across tab changes. Never intercept a specific destination.
export function DeviceWelcomeGate({ children }: { children: ReactNode }) {
	const { pathname, search, hash, state } = useLocation();
	const [entry] = useState(
		() => appleResourcesSupported() && pathname === defaultMessagePath() && !search && !hash && !state,
	);
	if (!entry) return children;
	return <HomeEntry>{children}</HomeEntry>;
}

function HomeEntry({ children }: { children: ReactNode }) {
	const { pathname, search, hash, state } = useLocation();
	const { storage } = useData();
	const me = useMe();
	const key = deviceWelcomeKey(me.data?.member.id, storage.get("installation-id"));
	const [dismissed, setDismissed] = useState<string>();
	if (pathname !== defaultMessagePath() || search || hash || state) return children;
	if (!key) return me.isLoading && me.fetchStatus === "fetching" ? <Splash /> : children;
	if (dismissed === key || storage.get(key) === "1") return children;
	return (
		<Welcome
			key={key}
			onSkip={() => setDismissed(key)}
			onDone={() => {
				storage.set(key, "1");
				setDismissed(key);
			}}
		/>
	);
}
