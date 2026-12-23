import { type ImgHTMLAttributes, useEffect, useState } from "react";
import { apiBaseUrl } from "../lib/config.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";

function protectedAvatar(src: string | undefined) {
	if (!src) return;
	const origin = apiBaseUrl();
	try {
		const url = new URL(src, origin);
		if (
			url.origin === origin &&
			url.protocol === "https:" &&
			!url.username &&
			!url.password &&
			url.pathname.startsWith("/files/avatars/")
		)
			return url.href;
	} catch {
		return;
	}
}

// <img> cannot send the native authorization header. Only the protected
// avatar route uses fetch. Embedded icons and previews still use direct URLs.
export function NativeAvatar({ src, alt, ...props }: ImgHTMLAttributes<HTMLImageElement>) {
	const endpoint = protectedAvatar(src);
	const [blob, setBlob] = useState<Blob>();
	const objectUrl = useObjectUrl(blob);
	useEffect(() => {
		if (!endpoint) return;
		const controller = new AbortController();
		void fetch(endpoint, { signal: controller.signal, redirect: "error", credentials: "omit" })
			.then(async (response) => (response.ok ? response.blob() : null))
			.then((data) => {
				if (!controller.signal.aborted && data?.type.startsWith("image/")) setBlob(data);
			})
			.catch(() => {});
		return () => controller.abort();
	}, [endpoint]);
	if (endpoint && !objectUrl) return null;
	return <img {...props} alt={alt ?? ""} src={endpoint ? objectUrl : src} />;
}
