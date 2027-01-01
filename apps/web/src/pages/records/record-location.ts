type Coordinates = Pick<GeolocationCoordinates, "latitude" | "longitude">;

export async function locateMac(automatic: boolean, active: () => boolean) {
	const { invoke } = await import("@tauri-apps/api/core");
	if (!active()) return;
	if (!automatic) await invoke("plugin:yonder-notifications|prepare_location");
	if (!active()) return;
	return invoke<Coordinates>("plugin:yonder-notifications|current_location");
}

export function locationError(reason: unknown) {
	switch (reason) {
		case "location_services_disabled":
			return "records.locateDisabled";
		case "location_permission_required":
			return "records.locateMacPermission";
		case "location_timeout":
		case 3:
			return "records.locateTimeout";
		case 1:
			return "records.locatePermission";
		default:
			return "records.locateFailed";
	}
}
