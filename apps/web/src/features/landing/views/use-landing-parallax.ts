import { type RefObject, useEffect } from "react";

/**
 * Lightweight damped scroll-parallax driver.
 * Smoothly interpolates scroll position and section progress into CSS variables
 * (--lp-desktop-y, --lp-phone-y, --lp-depth-y) using exponential damping so the
 * dual-device hero and product surfaces glide with physical weight.
 * Automatically becomes a no-op when `prefers-reduced-motion: reduce` is active.
 */
export function useLandingParallax(rootRef: RefObject<HTMLDivElement | null>) {
	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
		if (reduced) return;

		let rafId = 0;
		let targetY = window.scrollY;
		let currentY = targetY;

		const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

		const apply = (y: number) => {
			const vh = Math.max(window.innerHeight, 640);
			const heroRatio = clamp(y / (vh * 1.15), 0, 1.4);
			// Desktop rises gently; iPhone glides faster in foreground to create genuine depth.
			const desktopY = (heroRatio * -18).toFixed(2);
			const phoneY = (heroRatio * -54).toFixed(2);
			const phoneTilt = (clamp(1 - heroRatio * 1.2, 0, 1) * 1.5).toFixed(2);

			root.style.setProperty("--lp-desktop-y", `${desktopY}px`);
			root.style.setProperty("--lp-phone-y", `${phoneY}px`);
			root.style.setProperty("--lp-phone-tilt", `${phoneTilt}deg`);
			root.style.setProperty(
				"--lp-scroll-progress",
				clamp(y / Math.max(document.documentElement.scrollHeight - vh, 1), 0, 1).toFixed(4),
			);
		};

		const tick = () => {
			const diff = targetY - currentY;
			if (Math.abs(diff) > 0.35) {
				currentY += diff * 0.11;
				apply(currentY);
				rafId = window.requestAnimationFrame(tick);
			} else {
				currentY = targetY;
				apply(currentY);
				rafId = 0;
			}
		};

		const onScroll = () => {
			targetY = window.scrollY;
			if (!rafId) rafId = window.requestAnimationFrame(tick);
		};

		apply(currentY);
		window.addEventListener("scroll", onScroll, { passive: true });
		window.addEventListener("resize", onScroll, { passive: true });

		return () => {
			window.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", onScroll);
			if (rafId) window.cancelAnimationFrame(rafId);
		};
	}, [rootRef]);
}
