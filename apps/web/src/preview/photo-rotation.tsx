import type { Storage } from "@yonder/ui-data";
import {
	createContext,
	type ImgHTMLAttributes,
	useCallback,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

// A local capture and its synced scene have different recording IDs. Both keep the camera UUID.
export const meetingPhotoId = (id: string) => `meeting:${id}`;

export function photoRotations(storage: Storage, owner: string | undefined) {
	if (!owner) return null;
	const changes = new EventTarget();
	const fallback = new Map<string, number>();
	return {
		read(key: string) {
			const value = fallback.get(key) ?? Number(storage.get(key));
			return [1, 2, 3].includes(value) ? value : 0;
		},
		write(key: string, value: number) {
			if (value) storage.set(key, String(value));
			else storage.remove(key);
			if (Number(storage.get(key)) !== value) fallback.set(key, value);
			else fallback.delete(key);
			changes.dispatchEvent(new Event(key));
		},
		subscribe(key: string, notify: () => void) {
			changes.addEventListener(key, notify);
			return () => changes.removeEventListener(key, notify);
		},
		key(id: string | undefined) {
			// Accept stable IDs only. Never persist a signed URL, blob URL or filename.
			return id && /^(?:meeting:)?[-a-zA-Z0-9_]{1,160}$/.test(id) ? `image-turn.${owner}.${id}` : null;
		},
	};
}

export const PhotoRotations = createContext<ReturnType<typeof photoRotations>>(null);

export function usePhotoRotation(id?: string) {
	const store = useContext(PhotoRotations);
	const key = store?.key(id);
	const [local, setLocal] = useState(0);
	const subscribe = useCallback(
		(notify: () => void) => (store && key ? store.subscribe(key, notify) : () => {}),
		[key, store],
	);
	const turns = useSyncExternalStore(
		subscribe,
		() => (store && key ? store.read(key) : local),
		() => 0,
	);
	function rotate() {
		if (store && key) store.write(key, (store.read(key) + 1) % 4);
		else setLocal((turn) => (turn + 1) % 4);
	}
	return { turns, rotate };
}

export function PhotoThumbnail({
	photoId,
	...props
}: ImgHTMLAttributes<HTMLImageElement> & { photoId: string | undefined }) {
	const { turns } = usePhotoRotation(photoId);
	const ref = useRef<HTMLImageElement>(null);
	useLayoutEffect(() => {
		const image = ref.current;
		if (!image || turns % 2 === 0) return;
		// Keep the tile in layout. Fit the uncropped image into its transposed box before rotating.
		const fit = () => {
			const { clientWidth: w, clientHeight: h, naturalWidth: iw, naturalHeight: ih } = image;
			if (!w || !h || !iw || !ih) return;
			const cover = getComputedStyle(image).objectFit === "cover";
			const ratio = (cover ? Math.max : Math.min)(h / iw, w / ih);
			const x = (iw * ratio) / w,
				y = (ih * ratio) / h;
			image.style.objectFit = "fill";
			image.style.transform = `rotate(${turns * 90}deg) scale(${x},${y})`;
			image.style.clipPath = cover
				? `inset(${Math.max(0, 50 * (1 - w / (ih * ratio)))}% ${Math.max(0, 50 * (1 - h / (iw * ratio)))}%)`
				: "";
		};
		const reset = () => {
			image.style.objectFit = "";
			image.style.transform = "";
			image.style.clipPath = "";
		};
		const update = () => {
			reset();
			fit();
		};
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
		observer?.observe(image);
		image.addEventListener("load", update);
		update();
		return () => {
			observer?.disconnect();
			image.removeEventListener("load", update);
			reset();
		};
	}, [turns]);
	return <img {...props} ref={ref} alt={props.alt ?? ""} style={{ rotate: turns === 2 ? "180deg" : undefined }} />;
}
