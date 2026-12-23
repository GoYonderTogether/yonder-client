import { updaterPublicKey } from "./tauri-updater-config.mjs";

// This digest binds shared builds to one approved site. Temporary builds accept other origins.
export const releaseOrigin = "7fa93f616d0dd8adde6abdd6842e0c1f094c7178f8c73e409531ae8383707ceb";

function publicBytes(input) {
	const line = Buffer.from(updaterPublicKey(input), "base64").toString().trim().split(/\r?\n/)[1];
	return Buffer.from(line, "base64").subarray(10);
}

export function isolatedUpdaterKey(env) {
	const pubkey = updaterPublicKey(env.YONDER_INTERNAL_UPDATER_PUBKEY);
	// Compare the actual public key, not its comment or key ID.
	if (publicBytes(pubkey).equals(publicBytes(env.TAURI_UPDATER_PUBKEY))) throw Error("Production updater key refused");
	return pubkey;
}
