import { useId } from "react";

const p =
	"M1 12 Q0 5 8 4 L21 2 C51 -2 53 42 25 44 L18 45 L19 56 C20 66 6 67 5 57 Z M16 17 L17.3 31 L23 30 C33 29 31 14 22 16 Z";
const r = "M0 10 C0 3 7 1 12 4 C17 0 34 0 33 10 C32 20 21 12 16 17 Q14 19 14 23 L14 40 C14 49 0 49 0 40 Z";
const e =
	"M15 28 C19 34 26 33 30 30 C37 26 44 36 36 41 C22 51 1 44 1 23 C1 -6 43 -8 43 21 Q43 28 36 28 Z M15 17 L29 17 C27 11 18 10 15 17 Z";

const marks = {
	free: {
		letters: [
			[
				"M1 14 Q1 7 8 7 H37 C46 7 46 20 37 20 H15 V30 H32 C41 30 41 43 32 43 H15 V61 C15 71 1 71 1 61 Z",
				"translate(-1 1) rotate(-11 1 14)",
			],
			[r, "translate(43 15) rotate(-4 6 22)"],
			[e, "translate(74 16) rotate(1 22 22)"],
			[e, "translate(118 17) rotate(9 22 22)"],
		],
		frame: "scale(1.48 1.65) translate(1 0)",
		colors: ["#76c6ff", "#b4e5ff", "#7acfff", "#57bcfa", "#a8e6ff"],
		edge: "#d3f5ff",
	},
	plus: {
		letters: [
			[p, "translate(0 1)"],
			["M1 8 C1 -2 15 -2 15 8 L16 42 Q16 47 20 47 C29 47 29 61 18 61 Q2 61 2 46 Z", "translate(44 0)"],
			[
				"M1 9 C1 -1 15 -1 15 9 L15 28 C15 38 29 38 29 28 V9 C29 0 43 0 43 9 V42 C43 48 36 50 31 46 C19 52 1 46 1 29 Z",
				"translate(66 10) rotate(6 22 25)",
			],
			[
				"M35 8 C41 15 33 22 26 17 C20 13 13 14 16 17 C19 20 39 20 38 34 C38 51 11 51 3 42 C-3 35 4 27 11 31 C16 35 26 37 24 33 C23 30 2 31 2 16 C2 0 24 -3 35 8 Z",
				"translate(110 16) rotate(6 19 24)",
			],
		],
		frame: "scale(1.59 1.67) translate(1 1)",
		colors: ["#fac36b", "#ffda91", "#ffcf75", "#ffc354", "#ffdc92"],
		edge: "#ffedb7",
	},
	pro: {
		letters: [
			[p, "translate(0 0) rotate(-2 20 33)"],
			[r, "translate(47 12) rotate(2 8 20)"],
			["M1 23 C1 -7 46 -7 46 23 C46 53 1 53 1 23 Z M15 23 C15 36 32 36 32 23 C32 10 15 10 15 23 Z", "translate(76 15)"],
		],
		frame: "scale(1.92 1.71) translate(1 0)",
		colors: ["#619aff", "#245ac1", "#133d94", "#2b62cd", "#669de9"],
		edge: "#7ec3ff",
	},
	max: {
		letters: [
			[
				"M1 14 C0 7 8 5 12 11 L34 44 L46 7 C49 0 58 0 59 8 L65 54 C66 63 53 65 52 56 L49 34 L41 58 C39 63 33 65 29 59 L15 39 L18 59 C19 68 6 69 6 60 Z",
				"translate(0 0)",
			],
			[
				"M63 38 C63 9 106 9 106 39 L106 55 C106 62 98 64 94 60 C80 67 63 58 63 38 Z M75 39 C75 52 94 52 94 39 C94 26 75 26 75 39 Z",
				"",
			],
			[
				"M109 29 C104 21 114 15 119 22 L126 32 L135 24 C141 18 149 26 144 32 L133 44 L141 56 C146 64 135 70 130 62 L124 52 L115 61 C109 67 100 59 106 52 L117 41 Z",
				"",
			],
		],
		frame: "scale(1.62 1.68) translate(1 0)",
		colors: ["#10212b", "#426479", "#ade9ff", "#fff2bf", "#ffe9ef", "#f2efff"],
		edge: "#f4feff",
	},
} as const;

export function MembershipMark({ tier }: { tier: keyof typeof marks }) {
	const id = useId().replace(/:/g, "");
	const { letters, frame, colors, edge } = marks[tier];
	const metal = tier === "max";
	const stops = metal ? [0, 0.22, 0.42, 0.54, 0.7, 1] : [0, 0.28, 0.5, 0.74, 1];
	return (
		<svg
			aria-hidden="true"
			width="100%"
			viewBox="0 0 240 112"
			style={{ display: "block", height: "auto", aspectRatio: "240 / 112", overflow: "visible" }}
		>
			<defs>
				<linearGradient
					id={`${id}base`}
					gradientUnits="userSpaceOnUse"
					x1="116"
					y1={metal ? 7 : 0}
					x2={metal ? 103 : 94}
					y2="112"
				>
					{colors.map((color, i) => (
						<stop key={color} offset={stops[i]} stopColor={color} />
					))}
				</linearGradient>
				<linearGradient id={`${id}shine`} x1="0" y1="0" x2="1" y2=".3">
					<stop stopColor={edge} stopOpacity=".25" />
					<stop offset=".25" stopColor="white" stopOpacity="0" />
					<stop offset=".5" stopColor={metal ? "#ffe2ef" : edge} stopOpacity={metal ? 0.34 : 0.14} />
					<stop offset=".75" stopColor="white" stopOpacity="0" />
					<stop offset="1" stopColor={edge} stopOpacity=".23" />
				</linearGradient>
				<filter id={`${id}soft`} x="-30%" y="-50%" width="160%" height="200%" colorInterpolationFilters="sRGB">
					<feGaussianBlur stdDeviation={metal ? 5 : 3.5} />
				</filter>
				<clipPath id={`${id}letters`} transform={frame}>
					{letters.map(([d, transform]) => (
						<path key={d + transform} d={d} transform={transform} clipRule="evenodd" />
					))}
				</clipPath>
			</defs>
			<g clipPath={`url(#${id}letters)`}>
				<rect width="240" height="112" fill={`url(#${id}base)`} />
				<g transform={frame}>
					{letters.map(([d, transform]) => (
						<path
							key={d + transform}
							d={d}
							transform={transform}
							fill={`url(#${id}shine)`}
							fillRule="evenodd"
							stroke={edge}
							strokeWidth={1.8}
							strokeOpacity={metal ? 0.25 : 0.42}
							filter={`url(#${id}soft)`}
						/>
					))}
				</g>
			</g>
		</svg>
	);
}
