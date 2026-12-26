import type { DeviceModelEndpoint, DeviceModelProtocol } from "@yonder/protocol";
import { localFilesSupported, useLocalFilesContext } from "./local-files.ts";

export type { DeviceModelEndpoint };

const changed = new Set<() => void>();

export function onDeviceModelEndpointsChanged(listener: () => void) {
	changed.add(listener);
	return () => void changed.delete(listener);
}

export function notifyDeviceModelEndpointsChanged() {
	for (const listener of changed) listener();
}

export async function invokeDeviceModel<T>(name: string, args: Record<string, unknown>): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(`device_model_${name}`, args);
}

type EndpointRegistration =
	| {
			deviceId: string;
			baseUrl: string;
			label?: string;
			protocol?: DeviceModelProtocol;
			apiKey?: string;
			headers?: Record<string, string>;
	  }
	| {
			deviceId: string;
			endpointId: string;
			protocol?: DeviceModelProtocol;
			apiKey?: string;
			headers?: Record<string, string>;
	  };

export function useDeviceModelEndpointRegistration() {
	const context = useLocalFilesContext();
	if (!context || !localFilesSupported()) return undefined;
	return async (input: EndpointRegistration) => {
		if (input.deviceId !== context.deviceId) throw new Error("endpoint_unavailable");
		const hasHeaders = input.headers && Object.keys(input.headers).length > 0;
		// The bridge activates only from the application session, never from an incoming command.
		const endpoint =
			"endpointId" in input
				? await invokeDeviceModel<DeviceModelEndpoint>("set_key", {
						context,
						endpointId: input.endpointId,
						...(input.apiKey ? { apiKey: input.apiKey } : {}),
						...(hasHeaders ? { headers: input.headers } : {}),
					})
				: await invokeDeviceModel<DeviceModelEndpoint>("register", {
						context,
						id: crypto.randomUUID(),
						baseUrl: input.baseUrl,
						label: input.label || "Local models",
						protocol: input.protocol ?? "openai",
						...(input.apiKey ? { apiKey: input.apiKey } : {}),
						...(hasHeaders ? { headers: input.headers } : {}),
					});
		notifyDeviceModelEndpointsChanged();
		return endpoint;
	};
}
