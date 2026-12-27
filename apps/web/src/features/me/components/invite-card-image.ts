export const INVITE_CARD_FILENAME = "yonder-invitation.png";

/** Mobile browsers, WeChat, and WKWebView cannot save blob downloads straight to Photos. */
export function prefersLongPressSave(userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
	return /iPhone|iPad|iPod|Android|MicroMessenger|QQ\/|AlipayClient|Weibo|DingTalk|Feishu|Lark/i.test(userAgent);
}

/** Download the displayed poster, or return a PNG data URL on mobile/in-app shells for long-press saving. */
export async function saveInviteCard(
	poster: SVGSVGElement,
	filename = INVITE_CARD_FILENAME,
): Promise<{ mode: "downloaded" | "preview"; previewUrl?: string }> {
	const blob = await renderInviteCard(poster);
	if (prefersLongPressSave()) {
		const previewUrl = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () =>
				typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read failed"));
			reader.onerror = () => reject(reader.error ?? new Error("read failed"));
			reader.readAsDataURL(blob);
		});
		return { mode: "preview", previewUrl };
	}
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	return { mode: "downloaded" };
}

const INLINED_SVG_STYLES = [
	"fill",
	"fillOpacity",
	"stroke",
	"strokeOpacity",
	"strokeWidth",
	"strokeLinecap",
	"strokeLinejoin",
	"strokeDasharray",
	"color",
	"opacity",
	"display",
	"visibility",
	"fontFamily",
	"fontSize",
	"fontWeight",
	"letterSpacing",
	"textAnchor",
	"dominantBaseline",
] as const;

/** The displayed poster as a PNG, with all computed SVG styles inlined and no remote requests. */
export async function renderInviteCard(poster: SVGSVGElement): Promise<Blob> {
	const copy = poster.cloneNode(true) as SVGSVGElement;
	copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
	// The poster's own viewBox decides the size; jsdom and old engines without one fall back to 600 × 800.
	const width = poster.viewBox?.baseVal?.width || 600;
	const height = poster.viewBox?.baseVal?.height || 800;
	copy.setAttribute("width", String(width));
	copy.setAttribute("height", String(height));
	copy.style.width = `${width}px`;
	copy.style.height = `${height}px`;
	copy.style.maxHeight = "none";
	const posterStyle = getComputedStyle(poster);
	copy.style.fontFamily = posterStyle.fontFamily;
	const originals = [poster, ...poster.querySelectorAll("*")];
	const copies = [copy, ...copy.querySelectorAll("*")];
	originals.forEach((element, index) => {
		const style = getComputedStyle(element);
		const target = copies[index] as SVGElement;
		for (const property of INLINED_SVG_STYLES) {
			const value = style[property];
			if (value) target.style[property] = value;
		}
		target.removeAttribute("class");
	});
	// The offscreen poster is hidden only in the page. Preserve opacity on its children.
	copy.style.opacity = "1";
	const source = URL.createObjectURL(
		new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml;charset=utf-8" }),
	);
	try {
		const image = new Image();
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error("image unavailable"));
			image.src = source;
		});
		const canvas = document.createElement("canvas");
		canvas.width = width * 2;
		canvas.height = height * 2;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("canvas unavailable");
		context.fillStyle = "white";
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(image, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
		if (!blob) throw new Error("image unavailable");
		return blob;
	} finally {
		URL.revokeObjectURL(source);
	}
}
