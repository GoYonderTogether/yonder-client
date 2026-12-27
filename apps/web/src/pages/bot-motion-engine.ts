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

const gestures = ["peek", "blink", "nod", "stretch"] as const;
type Idle = (typeof gestures)[number] | "rest" | "attend" | "drowsy" | "sleep" | "wake";
const isTerminal = (state: BotAction) => state === "done" || state === "failed" || state === "paused";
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
		const next = glyphs.get(state) || null;
		// Fade the old tool in place before the eyes cross its position.
		const leaving = shown && shown !== next;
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
			} else if (h && !leaving) {
				const diff = p[0] - target,
					a = p[1] + w * diff,
					k = exp(-w * h);
				p[0] = target + (diff + h * a) * k;
				p[1] = (p[1] - w * h * a) * k;
			}
			return p[0];
		}
		const terminal = isTerminal(state);
		const breath = terminal || state === "idle" ? 0 : sin(u * 1.84) * 0.76 + sin(u * 1.03) * 0.24;
		let dip = 0;
		let x = 0,
			y = 0,
			lean = 0,
			wide = 1,
			open = 1,
			accent = 0;
		// Offsets from the face centre, before head rotation.
		let toolX = 0,
			toolY = 0,
			size = 1,
			tilt = 0;
		if (state === "listening") {
			const voice = (j: number) =>
				0.5 + 0.23 * sin(10 * t + j) + 0.17 * sin(16 * t - j * 1.2) + 0.1 * sin(6 * t + 2 * j);
			const a = t % 8.2;
			const nod = bump(a, 1.2, 0.16) + 0.48 * bump(a, 1.56, 0.14) + 0.85 * bump(a, 5.64, 0.23);
			x = -3.4 + 0.36 * breath;
			y = -0.6 + 2.05 * nod;
			lean = 12.4 + 0.8 * breath - 4.5 * nod;
			open = 1.07 - 0.12 * nod;
			wide = 0.96;
			accent = 0.045;
			toolX = 22.1;
			toolY = -2.8;
			size = 0.96;
			const heights = [6.5 + 4 * voice(1.7), 9.5 + 6 * voice(0), 6.5 + 3.8 * voice(-1)];
			heights.forEach((length, i) => {
				bar(glyphs.get(state)?.children[i], (i - 1) * 4.53, 0, 3.05, length);
			});
		} else if (state === "waiting") {
			const a = t % 6.8;
			const sigh = hold(a, 0.12, 2.63, 1.1);
			const peep = hold(a, 3.18, 4.9, 0.32);
			x = 2.45 - 1.65 * peep;
			y = 1.8 + 1.04 * sigh - 2.9 * peep;
			lean = 5.2 - 3.6 * peep;
			open = 0.69 - 0.12 * sigh + 0.27 * peep;
			wide = 1.02;
			toolX = -21.6;
			toolY = -4 + 1.3 * sigh;
			size = 0.88;
			tilt = -4 + 8 * sigh + 180 * ease((a - 3.24) / 0.68);
		} else if (state === "working") {
			// Look up to think, then hold still while the spark catches up.
			const a = t % 5.6;
			const glance = hold(a, 0.14, 1.52, 0.38) - hold(a, 1.8, 3.9, 0.46);
			const spark = bump(a, 1.38, 0.26) + 0.72 * bump(a, 3.66, 0.34);
			x = 0.6 + 3.45 * glance;
			y = -2.6 - 1.12 * spark;
			lean = -4 + 3.9 * glance;
			open = 0.92 + 0.1 * spark;
			wide = 0.97;
			accent = 0.035 + 0.055 * spark;
			toolX = 8.9 + 2.1 * glance;
			toolY = -20.6 + 0.85 * glance;
			size = 0.78 + 0.17 * spark;
			tilt = 12 + 24 * spark;
		} else if (state === "search") {
			const a = t % 4.9;
			const scan =
				-1 +
				1.08 * ease(a / 0.54) +
				0.92 * ease((a - 1.02) / 0.68) -
				1.34 * ease((a - 2.48) / 0.72) -
				0.66 * ease((a - 4.1) / 0.48);
			const focus = hold(a, 1.74, 2.52, 0.18) + 0.62 * hold(a, 3.2, 3.96, 0.25);
			x = 0.5 - 1.55 * focus;
			y = -1.4 + 3.6 * scan;
			lean = 4.6 * scan - 2;
			open = 0.91 - 0.16 * focus;
			wide = 0.94;
			toolX = -21.45;
			toolY = -2.5 + 5.2 * scan;
			size = 0.88 + 0.045 * focus;
		} else if (state === "organize") {
			const a = reduced ? 2.25 : t % 4.85;
			const read = ease(a / 0.55) + ease((a - 0.66) / 0.55) + ease((a - 1.53) / 0.55) - 3 * ease((a - 3.46) / 0.59);
			x = -0.55 - 1.4 * cos(read * 2 * PI);
			y = 1.55 + 0.62 * read;
			lean = -5.3 + read * 0.78;
			open = 0.9;
			wide = 0.98;
			toolX = -1.7;
			toolY = 21.25;
			size = 0.93;
			for (let j = 0; j < 3; j++) {
				const align = hold(a, 0.05 + j * 0.67, 4.1 - j * 0.12, 0.43);
				const w = ([9.9, 12.3, 7.4][j] ?? 0) + ([3.5, -1.1, 1.2][j] ?? 0) * align;
				const px = ([-2.1, 0.85, 1.3][j] ?? 0) * (1 - align) + align * (w / 2 - 6.7);
				bar(glyphs.get(state)?.children[j], px, (j - 1) * 4.55, w, 2.65);
			}
		} else if (state === "parallel") {
			// Check each branch with the eyes, returning to centre between passes.
			const a = t % 4.65;
			const turn = hold(a, 0.12, 1.3, 0.24) - hold(a, 1.44, 3.25, 0.28);
			const gather = bump(a, 3.65, 0.3);
			x = 5.3 * turn;
			y = -1.88 + 1.65 * gather;
			lean = 4.5 * turn - 1.5;
			open = 0.96 - 0.1 * gather;
			wide = 0.95;
			accent = 0.05;
			toolX = turn * 2;
			toolY = -22.25;
			size = 0.94 + 0.06 * gather;
		} else if (state === "typing") {
			// A longer line, a short answer, then lift the pencil to reread.
			const line = t % 4.24;
			const a = line < 1.65 ? line : line - 1.65;
			const length = line < 1.65 ? 1 : 0.66;
			const read =
				length * (ease(a / 0.26) + ease((a - 0.38) / 0.23) + ease((a - 0.76) / 0.26) - 3 * ease((a - 1.16) / 0.27));
			const tap = 0.8 * bump(a, 0.2, 0.08) + bump(a, 0.56, 0.09) + 0.7 * bump(a, 0.93, 0.08);
			const lift = hold(a, 1.07, 1.59, 0.14) + hold(line, 3.25, 4.21, 0.32);
			toolX = 3.5 + 2.6 * read;
			toolY = 20.9 + 1.55 * tap - 1.35 * lift;
			// The point of the pencil sits to the lower left of its centre.
			x = toolX - 7;
			y = 3.2 + 0.59 * tap - 0.8 * lift;
			lean = 3.45 + 1.2 * read + tap;
			open = 0.86 - 0.055 * tap;
			wide = 0.98;
			size = 0.95;
			tilt = 20 - 7 * tap + 6 * lift;
		} else if (state === "memory") {
			const a = t % 5.24;
			const page = hold(a, 1.24, 4.27, 0.38);
			const read = hold(a, 0.18, 1.44, 0.56) + hold(a, 1.74, 3.32, 0.74);
			x = -4.3 + 4.9 * page;
			y = 2.05 + 1.45 * read;
			lean = -5 + 4.2 * page;
			open = 0.93 - 0.07 * read;
			toolX = -5.2;
			toolY = 20.8;
			size = 0.92;
			tilt = 7 * page - 8;
		} else if (state === "schedule") {
			const a = t % 4.8;
			const check = hold(a, 0.44, 2.8, 0.36);
			const tick = bump(a, 1.03, 0.13) + 0.8 * bump(a, 2.12, 0.15);
			x = 0.4 - 2.35 * check;
			y = 0.8 + 0.85 * check + 0.55 * tick;
			open = 0.86;
			lean = -3 + 3 * check;
			toolX = -14.9 + 1.1 * check;
			toolY = 16.75 + 0.8 * tick;
			size = 0.86;
			tilt = -9 + 5 * check;
		} else if (state === "confirm") {
			const curious = bump(t, 0.29, 0.18) + 0.48 * hold(t % 8.6, 5.4, 6.66, 0.42);
			x = -0.6 + 0.28 * breath;
			y = -0.8 - 0.9 * curious;
			lean = 7.9 + 2.4 * curious;
			open = 1.04 + 0.07 * curious;
			toolX = 8;
			toolY = -20.9;
			size = 0.93 + 0.065 * curious;
		} else if (state === "paused") {
			const settle = bump(t, 0.27, 0.21);
			x = -0.55;
			y = 2.55 + 1.12 * settle;
			lean = -5.8 * hold(t, 0, 1.21, 0.31);
			open = 0.52 - 0.12 * settle;
			wide = 1.01;
			toolX = 22.65;
			toolY = 3.2;
		} else if (state === "failed") {
			const no = -3.6 * bump(t, 0.115, 0.085) + 3.65 * bump(t, 0.29, 0.095) - 1.6 * bump(t, 0.46, 0.1);
			x = -1.52 + no;
			y = 2.62 + 0.7 * bump(t, 0.38, 0.23);
			lean = -4.35 * (1 - ease((t - 0.57) / 0.55)) + no;
			open = 0.77 - 0.26 * bump(t, 0.31, 0.15);
			wide = 0.99;
			toolX = 22.9;
			toolY = -1;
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
			toolX = 15.8 + 1.35 * lift;
			toolY = -16.8 + 1.1 * lift;
			size = 0.77 + 0.1 * lift - 0.04 * settle;
			tilt = 8 + 14 * lift;
		} else {
			const a = idleTime;
			const point = gesture === "attend" && attention?.sample(h);
			if (point) {
				x = 8.6 * point.x;
				y = 7 * point.y;
				lean = 9 * point.x + 2 * point.y;
				open = 1.04;
				settle = 0.9;
			} else if (gesture === "peek") {
				const peek = side * hold(a, 0.06, 1.18, 0.27);
				const inhale = hold(a, 0.02, 1.54, 0.64);
				x = 4.9 * peek;
				y = -1.2 * inhale - 0.94 * peek;
				lean = 7.6 * peek;
				open = 1 + 0.06 * inhale;
			} else if (gesture === "nod") {
				const nod = bump(a, 0.38, 0.18) + 0.42 * bump(a, 0.86, 0.14);
				dip = 1.5 * nod;
				y = 2.4 * nod;
				lean = -4.6 * nod;
				open = 1 - 0.37 * nod;
			} else if (gesture === "stretch") {
				const reach = hold(a, 0, 1.65, 0.72);
				dip = -1.75 * reach;
				y = -2.7 * reach;
				lean = -6.8 * reach;
				open = 1 + 0.11 * reach;
			} else if (gesture === "drowsy") {
				// Droop, briefly catch oneself, then settle into the first breath.
				const sink = 0.7 * hold(a, 0, 1.28, 0.52) + ease((a - 1.04) / 1.06);
				dip = 1.9 * sink;
				y = 2.8 * sink;
				lean = 8.6 * sink;
				open = 1 - 0.87 * sink;
			} else if (gesture === "sleep") {
				const inhale = (1 - cos((2 * PI * a) / 4.8)) / 2;
				dip = 1.9 - 2 * inhale;
				y = 2.8 - 0.55 * inhale;
				lean = 8.6 - 3 * inhale;
				open = 0.13;
				wide = 1 + 0.08 * inhale;
			} else if (gesture === "wake") {
				const lift = bump(a, 0.38, 0.22);
				dip = -1.55 * lift;
				y = -1.1 * lift;
				lean = -5.4 * lift;
				open = 1 + 0.15 * lift;
			}
		}
		// A saccade leads; the head settles a fraction later. Blinks have their own clock.
		const gx = follow("x", x, 27) * 0.71 + follow("pan", x, 10.5) * 0.29;
		const gy = follow("y", y, 27) * 0.72 + follow("lift", y, 11) * 0.28 + (state === "idle" ? 0 : 0.53 * breath);
		// A slower echo adds a small overshoot without restarting on state changes.
		const target = reduced ? 0 : lean;
		const roll = follow("roll", target, 12);
		const angle = roll + 0.32 * (roll - follow("trail", target, 6));
		const nod = follow("nod", !reduced && state === "done" ? (y - 0.7) * 0.42 : dip, 18);
		attr(head, "transform", `translate(0 ${round(nod)}) rotate(${round(angle)} 32 32)`);
		const sx = follow("w", wide, 16),
			sy = follow("h", open, 22);
		const blinkTime = state === "idle" ? idleTime : u % 13.6;
		const blink = (at: number) => ease((blinkTime - at) / 0.065) * (1 - ease((blinkTime - at - 0.072) / 0.115));
		const idleBlink = () => {
			if (gesture === "peek") return blink(0.81);
			if (gesture === "blink") return max(blink(0.08), 0.86 * blink(0.37));
			if (gesture === "wake") return blink(0.57);
			if (gesture === "stretch") return blink(1.1);
			return 0;
		};
		const eyelid = terminal
			? 0
			: state === "idle"
				? idleBlink()
				: max(blink(1.94), blink(5.48), 0.75 * blink(5.775), blink(10.34));
		attr(gaze, "transform", `translate(${round(gx)} ${round(gy)})`);
		attr(
			lids,
			"transform",
			`translate(32 32) scale(${round(sx)} ${round(sy * (1 - 0.89 * eyelid))}) translate(-32 -32)`,
		);
		attr(light, "opacity", round(0.07 + 0.025 * breath + follow("shine", accent, 12)));
		// Never collapse a symbol. Clear the old outline before revealing its successor.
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
			fade = shown && (fade > 0 || age >= 0.21) ? min(1, fade + h / 0.095) : 0;
		}
		attr(mark, "opacity", round(ease(fade)));
		if (shown && shown === next) {
			attr(shown, "display", "inline");
			attr(
				mark,
				"transform",
				`translate(${round(32 + toolX)} ${round(32 + toolY)}) rotate(${round(tilt)}) scale(${round(size)})`,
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
	let idleTime = 0;
	let gesture: Idle = "rest";
	let side = 1;
	let index = 0;
	let napDelay = 0;
	function setGesture(next: Idle, duration: number) {
		gesture = next;
		idleTime = 0;
		settle = duration;
		if (action() === "idle") attr(svg, "data-bot-idle", gesture);
		else svg.removeAttribute("data-bot-idle");
	}
	function playIdle() {
		if (!attention) return;
		if (attention.quietFor() >= napDelay) {
			setGesture("drowsy", 2.3);
		} else {
			const next = gestures[index] ?? "peek";
			setGesture(next, next === "blink" ? 0.8 : 2.2);
			index = (index + 1 + Math.floor(Math.random() * (gestures.length - 1))) % gestures.length;
		}
		wake();
	}
	function followInput(look: boolean) {
		if (gesture === "sleep" || gesture === "drowsy") {
			setGesture("wake", 1.5);
		} else if (look && gesture !== "wake") {
			setGesture("attend", 0.9);
		} else return;
		window.clearTimeout(timer);
		wake();
	}
	function wake() {
		if (frame || !visible || document.hidden || media?.matches) return;
		previous = max(previous, performance.now());
		frame = window.requestAnimationFrame(tick);
	}
	function tick(now: number) {
		const dt = max(0, min((now - previous) / 1000, 0.1));
		// Breathing spans several seconds. Leave the SVG untouched between small steps.
		if (gesture === "sleep" && dt < 0.06) {
			frame = window.requestAnimationFrame(tick);
			return;
		}
		previous = now;
		idleTime += dt;
		settle -= dt;
		const state = action();
		render(state, dt, false);
		if (attention && settle <= 0) {
			if (gesture === "drowsy") {
				setGesture("sleep", 14.4);
				frame = window.requestAnimationFrame(tick);
				return;
			}
			if (gesture === "sleep") {
				setGesture("wake", 1.5);
				attention.restartQuietTime();
				napDelay = 32000 + 12000 * Math.random();
				frame = window.requestAnimationFrame(tick);
				return;
			}
			if (gesture === "peek") side *= -1;
			setGesture("rest", 0);
			timer = window.setTimeout(playIdle, 4100 + 2800 * Math.random());
			render("idle", 0, true);
			frame = 0;
		} else if (isTerminal(state) && age > 1.8) {
			frame = 0;
		} else {
			frame = window.requestAnimationFrame(tick);
		}
	}
	function stop() {
		window.cancelAnimationFrame(frame);
		frame = 0;
		window.clearTimeout(timer);
		attention?.dispose();
		attention = undefined;
		setGesture("rest", 0);
	}
	function resume() {
		stop();
		const state = action();
		const suspended = !!media?.matches || document.hidden || !visible;
		const resting = state === "idle" && (!last || last === "idle");
		render(state, 0, suspended || resting);
		if (suspended) return;
		if (state === "idle") {
			attention = observeGaze(svg, followInput, () => gesture === "rest");
			napDelay = 28000 + 10000 * Math.random();
			index = Math.floor(Math.random() * gestures.length);
			side = Math.random() < 0.5 ? 1 : -1;
			if (resting) {
				timer = window.setTimeout(playIdle, 1050);
				return;
			}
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
