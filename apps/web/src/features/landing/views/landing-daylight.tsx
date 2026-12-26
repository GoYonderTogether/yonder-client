import { Pause, Play } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Demo } from "./landing-sources.tsx";

const first = 500,
	last = 1096;
const time = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

// Generate a seamless band of cirrus once. Only its projected position changes.
function clouds(canvas: HTMLCanvasElement) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	canvas.width = 384;
	canvas.height = 98;
	const { width: w, height: h } = canvas;
	const image = ctx.createImageData(w, h);
	let seed = 102;
	const samples = Float32Array.from({ length: 256 * 256 }, () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	});
	function noise(x: number, y: number, n: number) {
		const i = Math.floor(x),
			j = Math.floor(y),
			u = smooth(x - i),
			v = smooth(y - j);
		const a = i % n,
			b = (i + 1) % n;
		return (
			((1 - u) * (samples[j * 256 + a] ?? 0) + u * (samples[j * 256 + b] ?? 0)) * (1 - v) +
			((1 - u) * (samples[j * 256 + a + 256] ?? 0) + u * (samples[j * 256 + b + 256] ?? 0)) * v
		);
	}
	const warp = Float32Array.from({ length: w }, (_, x) => Math.sin((x / w) * Math.PI * 4) * 0.45);
	for (let y = 0; y < h; y++) {
		const fade = 230 * Math.sin((y / h) * Math.PI) ** 1.2;
		for (let x = 0; x < w; x++) {
			let f = 0;
			for (let k = 1; k <= 64; k *= 2)
				f += (noise((x / w) * 4 * k, (y / h) * 3 * k + (warp[x] ?? 0) * k, 4 * k) - 0.5) / k ** 0.68;
			const i = (x + y * w) * 4;
			image.data[i] = 255;
			image.data[i + 1] = 251;
			image.data[i + 2] = 236;
			image.data[i + 3] = Math.round(fade * smooth(0.34 + f));
		}
	}
	ctx.putImageData(image, 0, 0);
}

function gull(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, phase: number, tilt: number) {
	// Outer wings trail the lift of the shoulder, then fold slightly on the upstroke.
	const elbow = Math.sin(phase) * 0.28 - 0.25,
		tip = elbow + Math.sin(phase - 0.55) * 0.48;
	ctx.save();
	ctx.translate(x, y);
	ctx.scale(size, size);
	ctx.rotate(tilt);
	ctx.beginPath();
	ctx.moveTo(-1, tip);
	ctx.quadraticCurveTo(-0.65, elbow - 0.24, -0.48, elbow - 0.14);
	ctx.lineTo(0, -0.06);
	ctx.quadraticCurveTo(0.62, elbow - 0.43, 1, tip * 0.86);
	ctx.quadraticCurveTo(0.63, elbow - 0.13, 0.18, 0.03);
	ctx.lineTo(-0.08, 0.15);
	ctx.quadraticCurveTo(-0.56, elbow - 0.1, -1, tip);
	ctx.fill();
	ctx.restore();
}

export function Daylight({
	t,
	blocked,
	paused,
	pause,
	setPeriod,
	phoneClock,
}: Pick<Demo, "t" | "blocked" | "paused" | "pause" | "phoneClock"> & { setPeriod: (n: number) => void }) {
	const layer = useRef<HTMLDivElement>(null),
		sky = useRef<HTMLCanvasElement>(null),
		scene = useRef<HTMLCanvasElement>(null),
		slider = useRef<HTMLInputElement>(null),
		stamp = useRef<HTMLTimeElement>(null),
		track = useRef<HTMLDivElement>(null);
	const motion = useRef({ minute: first, seconds: 0, period: -1, direction: 1 });

	const draw = useRef<() => void>(null);
	useEffect(() => {
		const canvas = scene.current,
			el = layer.current,
			cloudLayer = sky.current,
			label = stamp.current,
			input = slider.current,
			dial = track.current;
		if (!canvas || !el || !cloudLayer || !label || !input || !dial) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const styles = getComputedStyle(el);
		const gullColor = styles.getPropertyValue("--gull").trim();
		const reflection = styles.getPropertyValue("--reflection").trim();
		if (cloudLayer.width !== 384) clouds(cloudLayer);
		let displayedMinute = -1;
		let w = 0,
			h = 0,
			frame = 0,
			prev = 0,
			active = false;
		const m = motion.current;
		const resize = () => {
			w = el.clientWidth;
			h = el.clientHeight;
			const scale = Math.min(w < 780 ? 1.7 : 1.2, window.devicePixelRatio || 1);
			const width = Math.round(w * scale);
			const height = Math.round(h * 0.65 * scale);
			if (canvas.width !== width) canvas.width = width;
			if (canvas.height !== height) canvas.height = height;
			ctx.setTransform(scale, 0, 0, scale, 0, 0);
			paint();
		};
		const paint = () => {
			const t = m.seconds,
				p = (m.minute - first) / (last - first);
			const evening = smooth((p - 0.54) / 0.46),
				noon = Math.sin(Math.PI * p);
			const mobile = w < 780;
			const sunX = mobile ? 0.907 + 0.042 * Math.cos(p * Math.PI) : 0.856 + 0.056 * Math.cos(p * Math.PI);
			const sunY = mobile ? 0.27 - 0.173 * noon + 0.125 * p : 0.35 - 0.204 * noon + 0.12 * p;
			const horizon = mobile ? 0.402 : 0.512;
			el.style.setProperty("--noon", noon.toFixed(3));
			el.style.setProperty("--eve", evening.toFixed(3));
			el.style.setProperty("--sun-dx", `${(sunX - (mobile ? 0.949 : 0.912)) * w}px`);
			el.style.setProperty("--sun-dy", `${(sunY - (mobile ? 0.27 : 0.35)) * h}px`);
			cloudLayer.style.transform = `translateX(${-(13 + 12 * Math.sin(t * 0.039 - 1.1) + p * 6)}%)`;
			const minute = Math.round(m.minute);
			const next = minute >= 1028 ? 4 : minute >= 865 ? 3 : minute >= 750 ? 2 : minute >= 586 ? 1 : 0;
			if (m.period !== next) {
				m.period = next;
				setPeriod(next);
			}
			if (minute !== displayedMinute) {
				displayedMinute = minute;
				const clock = time(minute);
				label.textContent = clock;
				if (phoneClock.current) phoneClock.current.textContent = clock;
				input.value = String(minute);
				input.setAttribute("aria-valuetext", clock);
			}
			dial.style.setProperty("--dial", `${p * 100}%`);
			ctx.clearRect(0, 0, w, h);
			ctx.globalAlpha = 1;
			ctx.fillStyle = gullColor;
			const span = mobile ? 28 : 48;
			const birds: [number, number, number][] = [
				[0, 0, 1],
				[-0.041, -0.026, 0.68],
				[-0.052, 0.008, 0.77],
				[-0.09, -0.018, 0.49],
				[-0.1, 0.025, 0.47],
			];
			for (const [dx, dy, s] of birds) {
				const u = (t / span + (mobile ? 0.26 : 0.19) + dx) % 1;
				const x = w * (1.13 - u * 1.31);
				const center = mobile ? 102 : Math.max(110, h * 0.117);
				const side = mobile ? 0 : h * 0.15 * (1 - smooth((u - 0.152) / 0.09) * smooth((0.846 - u) / 0.13));
				const y = center + side + dy * (mobile ? 460 : 620) - 6 * Math.sin(u * 12) + 3 * Math.sin(t * 1.4 + s * 11);
				const phase = t * 4.3 + s * 21;
				gull(
					ctx,
					x,
					y,
					(mobile ? 7.8 : 11.8) * s,
					Math.sin(t * 0.8 + s * 12) > 0.2 ? phase : 0.1 * Math.sin(phase),
					Math.sin(phase * 0.25) * 0.2,
				);
			}
			if (!mobile) {
				ctx.fillStyle = reflection;
				// Narrow, perspective-scaled wave crests catch the light below the sun.
				for (let i = 0; i < 178; i++) {
					const z = (i * 0.61803) % 1;
					const y = h * (horizon + 0.003 + 0.124 * z);
					const x = w * (sunX + (0.025 + z * 0.062) * Math.sin(i * 17.917) + 0.002 * Math.sin(t + i));
					const k = Math.max(0, Math.sin(i * 7.19 + t * (2 + (i % 5) * 0.46))) ** 4;
					if (k < 0.1 || x / w > 0.98 - 0.14 * z || (x / w > 0.878 && x / w < 0.906 && z < 0.6)) continue;
					ctx.globalAlpha = k * (0.68 + 0.3 * evening);
					ctx.beginPath();
					ctx.ellipse(x, y, (1 + z * 6) * k, 0.3 + z * 0.8, 0, 0, Math.PI * 2);
					ctx.fill();
				}
			}
		};
		draw.current = paint;
		const tick = (now: number) => {
			if (!prev) prev = now;
			if (now - prev >= 32) {
				const dt = Math.min((now - prev) / 1000, 0.08);
				m.seconds += dt;
				m.minute = Math.max(first, Math.min(last, m.minute + dt * 32 * m.direction));
				if (m.minute === last || m.minute === first) m.direction *= -1;
				paint();
				prev = now;
			}
			frame = requestAnimationFrame(tick);
		};
		const update = () => {
			cancelAnimationFrame(frame);
			prev = 0;
			if (active && !paused && !document.hidden && !blocked) frame = requestAnimationFrame(tick);
		};
		const io = new IntersectionObserver(([entry]) => {
			active = !!entry?.isIntersecting;
			update();
		});
		io.observe(el);
		const ro = new ResizeObserver(resize);
		ro.observe(el);
		const reduce = matchMedia("(prefers-reduced-motion:reduce)");
		const change = () => {
			pause(reduce.matches);
			update();
		};
		reduce.addEventListener("change", change);
		document.addEventListener("visibilitychange", update);
		resize();
		return () => {
			cancelAnimationFrame(frame);
			io.disconnect();
			ro.disconnect();
			document.removeEventListener("visibilitychange", update);
			reduce.removeEventListener("change", change);
		};
	}, [blocked, phoneClock, setPeriod, pause, paused]);

	function seek(e: React.FormEvent<HTMLInputElement>) {
		pause(true);
		const m = motion.current;
		m.minute = Number(e.currentTarget.value);
		if (m.minute === last) m.direction = -1;
		if (m.minute === first) m.direction = 1;
		draw.current?.();
	}
	return (
		<>
			<div ref={layer} className="coast" aria-hidden="true">
				<div className="noon" />
				<div className="eve" />
				<canvas className="vapor" ref={sky} />
				<div className="sun" />
				<canvas ref={scene} className="air" />
			</div>
			<fieldset className="daylight" aria-label={t("海边的这一天", "A day by the sea")}>
				<button
					type="button"
					onClick={() => pause(!paused)}
					aria-label={paused ? t("播放一天", "Play the day") : t("暂停时间", "Pause time")}
				>
					{paused ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />}
				</button>
				<time ref={stamp}>08:20</time>
				<div data-focus-frame className="scrub" ref={track}>
					<div aria-hidden="true" className="wave">
						{wave.map(({ height, position }) => (
							<i key={position} style={{ height, "--i": position } as React.CSSProperties} />
						))}
					</div>
					<input
						data-focus-proxy
						ref={slider}
						type="range"
						min={first}
						max={last}
						defaultValue={first}
						onPointerDown={(e) => {
							e.currentTarget.setPointerCapture(e.pointerId);
							pause(true);
						}}
						onInput={seek}
						aria-label={t("拖动时间，查看对应记忆", "Change time to explore memories")}
					/>
				</div>
			</fieldset>
		</>
	);
}

const wave = [
	8, 13, 6, 10, 19, 12, 8, 16, 21, 12, 7, 4, 7, 13, 19, 10, 14, 6, 7, 15, 9, 12, 22, 14, 10, 8, 4, 9, 12, 18, 8, 11, 6,
	9, 15, 8, 4, 8, 14, 19, 7, 12, 10, 7,
].map((height, position) => ({ height, position }));
