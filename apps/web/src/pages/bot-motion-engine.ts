import { observeGaze } from "./bot-motion-gaze.ts";

export type BotAction =
	| "idle"
	| "listening"
	| "typing"
	| "working"
	| "waiting"
	| "done"
	| "failed"
	| "search"
	| "organize"
	| "parallel"
	| "confirm"
	| "paused"
	| "memory"
	| "schedule";

const { sin, cos, exp, PI, max, min } = Math;
const ease = (value: number) => {
	const v = max(0, min(1, value));
	return v * v * (3 - 2 * v);
};
const bump = (t: number, at: number, width: number) => exp(-(((t - at) / width) ** 2));
const hold = (t: number, a: number, b: number, edge: number) => ease((t - a) / edge) * ease((b - t) / edge);
const round = (x: number) => Math.round(x * 1000) / 1000;
const attr = (el: Element, key: string, value: string | number) => {
	if (el.getAttribute(key) !== String(value)) el.setAttribute(key, String(value));
};

export function animateBot(svg: SVGSVGElement, action: () => BotAction) {
	const head = svg.querySelector("[data-bot-head]");
	const light = svg.querySelector("[data-light]");
	const gaze = svg.querySelector("[data-gaze]");
	const lids = svg.querySelector("[data-blink]");
	const mark = svg.querySelector("[data-symbol]");
	if (!head || !lids || !mark || !light || !gaze) return;
	const glyphs = new Map(
		Array.from(mark.children, (el) => {
			attr(el, "display", "none");
			return [el.getAttribute("data-glyph"), el] as const;
		}),
	);
	let shown: Element | null | undefined,
		fade = 0;
	function bar(el: Element | undefined, x: number, y: number, w: number, h: number) {
		if (!el) return;
		attr(el, "x", round(x - w / 2));
		attr(el, "y", round(y - h / 2));
		attr(el, "width", round(w));
		attr(el, "height", round(h));
		attr(el, "rx", round(min(w, h) / 2));
	}
	const memory = new Map<string, [number, number]>();
	let last: BotAction | undefined,
		age = 0,
		time = 0;
	const render = (state: BotAction, dt: number, reduced: boolean) => {
		if (state !== last) {
			age = 0;
			last = state;
		}
		const h = max(0, min(dt, 0.25));
		if (!reduced) {
			age += h;
			time += h;
		}
		const t = reduced ? 0.88 : age;
		const u = reduced ? 0 : time;
		// Exact critically damped spring. Each coordinate retains velocity across interruptions.
		function follow(name: string, target: number, w: number) {
			let p = memory.get(name);
			if (!p) {
				p = [target, 0];
				memory.set(name, p);
			}
			if (reduced) {
				p[0] = target;
				p[1] = 0;
			} else if (h) {
				const diff = p[0] - target,
					a = p[1] + w * diff,
					k = exp(-w * h);
				p[0] = target + (diff + h * a) * k;
				p[1] = (p[1] - w * h * a) * k;
			}
			return p[0];
		}
		const breath = sin(u * 1.84) * 0.76 + sin(u * 1.03) * 0.24;
		const pulse = sin(t * 5.1) * 0.67 + sin(t * 3.4) * 0.33;
		let x = 0,
			y = 0,
			lean = 0,
			wide = 1,
			open = 1,
			accent = 0;
		let theta = -48,
			radius = 23,
			size = 1,
			tilt = 0;
		if (state === "listening") {
			const voice = (j: number) =>
				0.5 + 0.23 * sin(10 * t + j) + 0.17 * sin(16 * t - j * 1.2) + 0.1 * sin(6 * t + 2 * j);
			const nod = bump(t % 4.9, 1.2, 0.16) + 0.52 * bump(t % 4.9, 1.56, 0.14);
			x = -3.4 + 0.52 * pulse;
			y = -0.6 + 1.65 * nod;
			lean = 13 + 1.6 * pulse - 3.2 * nod;
			open = 1.07 - 0.12 * nod;
			wide = 0.96;
			accent = 0.045;
			theta = -16;
			radius = 22.6;
			const heights = [6.5 + 4 * voice(1.7), 9.5 + 6 * voice(0), 6.5 + 3.8 * voice(-1)];
			heights.forEach((length, i) => {
				bar(glyphs.get(state)?.children[i], (i - 1) * 4.53, 0, 3.05, length);
			});
		} else if (state === "waiting") {
			const sigh = sin(t * 1.64),
				peep = hold(t % 6.3, 3.18, 4.9, 0.32);
			x = -3.3 + 3.25 * peep;
			y = 1.8 + 1.04 * sigh - 2.9 * peep;
			lean = 5.2 - 3.6 * peep;
			open = 0.69 - 0.12 * sigh + 0.27 * peep;
			wide = 1.02;
			theta = -77 - 5 * sigh;
			radius = 22.2;
			size = 0.95;
			tilt = -6 + 7 * sigh;
		} else if (state === "working") {
			const glance = 0.75 * sin(2.15 * t - 0.68) + 0.25 * sin(3.4 * t - 0.5);
			x = 0.7 + 2.8 * glance;
			y = -3.1 + 0.56 * pulse;
			lean = -4.8 + 5.3 * glance;
			open = 0.92 + 0.055 * pulse;
			wide = 0.97;
			accent = 0.065;
			theta = -64 + 6.8 * glance;
			radius = 23.1;
			size = 0.815 + 0.06 * sin(3.5 * t);
			tilt = 12 + 19 * sin(t * 2.6);
		} else if (state === "search") {
			const a = t % 3.7;
			const scan = -1 + 1.08 * ease(a / 0.65) + 0.92 * ease((a - 1.02) / 0.68) - 2 * ease((a - 2.4) / 1.17);
			const focus = hold(a, 1.74, 2.52, 0.18);
			x = 5.35 * scan;
			y = -0.4 + 1.14 * focus;
			lean = 6 * scan - 3;
			open = 0.91 - 0.16 * focus;
			wide = 0.94;
			theta = -90 + 23 * scan;
			radius = 22.6;
			size = 0.91 + 0.1 * focus;
		} else if (state === "organize") {
			const a = reduced ? 2.25 : t % 3.65;
			const read = ease(a / 0.55) + ease((a - 0.69) / 0.55) + ease((a - 1.35) / 0.55) - 3 * ease((a - 2.99) / 0.59);
			x = -0.55 - 1.4 * cos(read * 2 * PI);
			y = -0.2 + 1.58 * read;
			lean = -5.3 + read * 0.78;
			open = 0.9;
			wide = 0.98;
			theta = -81;
			radius = 22.55;
			for (let j = 0; j < 3; j++) {
				const align = hold(a, 0.05 + j * 0.48, 3.45 - j * 0.18, 0.43);
				const w = ([9.9, 12.3, 7.4][j] ?? 0) + ([3.5, -1.1, 1.2][j] ?? 0) * align;
				const px = ([-2.1, 0.85, 1.3][j] ?? 0) * (1 - align) + align * (w / 2 - 6.7);
				bar(glyphs.get(state)?.children[j], px, (j - 1) * 4.55, w, 2.65);
			}
		} else if (state === "parallel") {
			const turn = Math.tanh(sin(3.15 * t + 0.4) * 2);
			x = 4.1 * turn;
			y = 1.35 + 0.78 * pulse;
			lean = 7 * turn - 1.5;
			open = 0.96;
			wide = 0.95;
			accent = 0.05;
			theta = -90 + turn * 5;
			radius = 22.25;
			size = 0.94 + 0.03 * pulse;
		} else if (state === "typing") {
			const line = t % 2.92,
				a = line % 1.46;
			const read = ease(a / 0.26) + ease((a - 0.38) / 0.23) + ease((a - 0.76) / 0.26) - 3 * ease((a - 1.16) / 0.23);
			const tap = 0.8 * bump(a, 0.2, 0.08) + bump(a, 0.56, 0.09) + 0.7 * bump(a, 0.93, 0.08);
			x = -3.6 + 2.25 * read;
			y = 3.8 + tap + 0.52 * sin(2.15 * t);
			lean = 3 + 2.8 * sin(4 * t) + tap;
			open = 0.86 - 0.055 * tap;
			wide = 0.98;
			theta = -59 + 4 * (read - 1.5);
			radius = 22.6 - 0.94 * tap;
			size = 0.91;
			tilt = 6 - 9 * tap;
		} else if (state === "memory") {
			const turn = hold(t % 3.25, 1.1, 3.2, 0.56);
			x = -3 + 6 * turn;
			y = 1.7 + 0.75 * pulse;
			lean = -4 + 3 * turn;
			open = 0.88;
			theta = -84;
			radius = 22;
			tilt = 8 * turn - 4;
		} else if (state === "schedule") {
			const check = hold(t % 3.5, 0.6, 2.8, 0.4);
			x = -1 + 2.6 * check;
			y = 1.9 - 3 * check + 0.45 * pulse;
			lean = -3 + 3 * check;
			theta = -68;
			radius = 22;
			size = 0.94;
			tilt = 4 - 6 * check;
		} else if (state === "confirm") {
			const curious = bump(t, 0.29, 0.18);
			x = -0.6 + 0.28 * breath;
			y = -0.8 - 0.9 * curious;
			lean = 7.9 + 2.4 * curious;
			open = 1.04 + 0.07 * curious;
			theta = -69;
			radius = 22.6;
			size = 0.93;
		} else if (state === "paused") {
			const settle = bump(t, 0.27, 0.21);
			x = -0.55;
			y = 2.55 + 1.12 * settle;
			lean = -5.8;
			open = 0.52 - 0.12 * settle;
			wide = 1.01;
			theta = -49;
			radius = 22.6;
		} else if (state === "failed") {
			const no = -3.6 * bump(t, 0.115, 0.085) + 3.65 * bump(t, 0.29, 0.095) - 1.6 * bump(t, 0.46, 0.1);
			x = -1.52 + no;
			y = 2.62 + 0.7 * bump(t, 0.38, 0.23);
			lean = -4.35 + no;
			open = 0.77 - 0.26 * bump(t, 0.31, 0.15);
			wide = 0.99;
			theta = -42;
			radius = 22.4;
			tilt = no * 2.7;
		} else if (state === "done") {
			const dip = bump(t, 0.13, 0.1),
				lift = bump(t, 0.38, 0.17),
				settle = bump(t, 0.68, 0.14);
			x = -0.7 - 2.1 * lift;
			y = 0.7 + 3.8 * dip - 2.9 * lift + 0.9 * settle;
			lean = 4 * dip - 7 * lift + 2 * settle;
			open = 1 - 0.6 * dip + 0.16 * lift;
			wide = 1 + 0.04 * dip;
			accent = 0.1 * lift;
			theta = -48 + 5 * lift;
			radius = 23.6;
			size = 0.77 + 0.1 * lift - 0.04 * settle;
			tilt = 8 + 14 * lift;
		} else {
			const point = attention?.sample(h);
			if (point) {
				x = 8.6 * point.x;
				y = 7 * point.y;
				lean = 9 * point.x + 2 * point.y;
				open = 1.04;
				settle = 0.9;
			}
		}
		// A saccade leads; the head settles a fraction later. Blinks have their own clock.
		const gx = follow("x", x, 27) * 0.71 + follow("pan", x, 10.5) * 0.29;
		const gy = follow("y", y, 27) * 0.72 + follow("lift", y, 11) * 0.28 + (state === "idle" ? 0 : 0.53 * breath);
		// A slower echo adds a small overshoot without restarting on state changes.
		const target = reduced ? 0 : lean;
		const roll = follow("roll", target, 12);
		const angle = roll + 0.32 * (roll - follow("trail", target, 6));
		const nod = follow("nod", !reduced && state === "done" ? (y - 0.7) * 0.42 : 0, 18);
		attr(head, "transform", `translate(0 ${round(nod)}) rotate(${round(angle)} 32 32)`);
		const sx = follow("w", wide, 16),
			sy = follow("h", open, 22);
		const blinkTime = state === "idle" ? idleBlink : u % 13.6;
		const blink = (at: number) => ease((blinkTime - at) / 0.065) * (1 - ease((blinkTime - at - 0.072) / 0.115));
		const eyelid = state === "idle" ? blink(0) : max(blink(1.94), blink(5.48), 0.75 * blink(5.775), blink(10.34));
		attr(gaze, "transform", `translate(${round(gx)} ${round(gy)})`);
		attr(
			lids,
			"transform",
			`translate(32 32) scale(${round(sx)} ${round(sy * (1 - 0.89 * eyelid))}) translate(-32 -32)`,
		);
		attr(light, "opacity", round(0.07 + 0.025 * breath + follow("shine", accent, 12)));
		// Never collapse a symbol. Clear the old outline before revealing its successor.
		const next = glyphs.get(state) || null;
		if (shown === undefined || reduced) {
			if (shown && shown !== next) attr(shown, "display", "none");
			shown = next;
			fade = shown ? 1 : 0;
		} else if (shown && next !== shown) {
			fade = max(0, fade - h / 0.063);
			if (!fade) {
				attr(shown, "display", "none");
				shown = next;
			}
		} else {
			shown = next;
			fade = shown ? min(1, fade + h / 0.14) : 0;
		}
		// A quick look towards the right leaves less space for a voiceprint.
		// Reveal it only when the face has eased into its listening pose.
		const space = shown === glyphs.get("listening") ? ease((-gx - 1.24) / 1.04) : 1;
		attr(mark, "opacity", round(space * ease(fade)));
		if (shown && shown === next) {
			attr(shown, "display", "inline");
			const a = (theta * PI) / 180;
			attr(
				mark,
				"transform",
				`translate(${round(32 + radius * cos(a))} ${round(32 + radius * sin(a))}) rotate(${round(tilt)}) scale(${round(size)})`,
			);
		}
	};

	const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
	let attention: ReturnType<typeof observeGaze> | undefined;
	let visible = typeof IntersectionObserver === "undefined";
	let frame = 0;
	let timer = 0;
	let previous = 0;
	let settle = 0;
	let idleBlink = 1;
	function wake() {
		if (frame || !visible || document.hidden || media?.matches) return;
		previous = max(previous, performance.now());
		frame = window.requestAnimationFrame(tick);
	}
	function tick(now: number) {
		const dt = max(0, min((now - previous) / 1000, 0.1));
		previous = now;
		idleBlink += dt;
		settle -= dt;
		render(action(), dt, false);
		if (attention && settle <= 0 && idleBlink > 0.2) {
			render("idle", 0, true);
			frame = 0;
		} else {
			frame = window.requestAnimationFrame(tick);
		}
	}
	// Let a settled face sleep between blinks. Input wakes the existing
	// spring rather than starting a second animation on the same SVG.
	function blink() {
		idleBlink = 0;
		wake();
		timer = window.setTimeout(blink, 5100);
	}
	function stop() {
		window.cancelAnimationFrame(frame);
		frame = 0;
		window.clearTimeout(timer);
		attention?.dispose();
		attention = undefined;
		idleBlink = 1;
	}
	function resume() {
		stop();
		const state = action();
		const suspended = !!media?.matches || document.hidden || !visible;
		const resting = state === "idle" && (!last || last === "idle");
		render(state, 0, suspended || resting);
		if (suspended) return;
		if (state === "idle") {
			attention = observeGaze(svg, wake);
			timer = window.setTimeout(blink, 4300);
			if (resting) return;
		}
		settle = 0.9;
		wake();
	}
	const observer = visible
		? undefined
		: new IntersectionObserver(([entry]) => {
				visible = !!entry?.isIntersecting;
				resume();
			});
	observer?.observe(svg);
	resume();
	media?.addEventListener("change", resume);
	document.addEventListener("visibilitychange", resume);
	return {
		update: resume,
		dispose() {
			stop();
			observer?.disconnect();
			media?.removeEventListener("change", resume);
			document.removeEventListener("visibilitychange", resume);
		},
	};
}
