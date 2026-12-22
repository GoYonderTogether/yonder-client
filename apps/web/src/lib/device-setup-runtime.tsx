import { useEffect } from "react";
import { envEnsure, envSupported } from "./env.ts";
import { useLocalFilesContext } from "./local-files.ts";

/** Prepare the runtime at sign-in. Only the owner can enable a device capability. */
export function DeviceSetupRuntime() {
	const context = useLocalFilesContext();
	useEffect(() => {
		if (!context || !envSupported()) return;
		void envEnsure({ deferLargeComponents: true }).catch(() => {});
	}, [context]);
	return null;
}
