import { type TaskIconId, taskIconFor } from "@yonder/protocol";

type Variant = "line" | "geo" | "soft" | "sticker";

const defaults = {
	checklist: "line",
	calendar: "line",
	mail: "line",
	finance: "line",
	code: "line",
	cleaning: "line",
	package: "line",
	travel: "geo",
	research: "geo",
	writing: "geo",
	study: "geo",
	shopping: "geo",
	transport: "geo",
	fitness: "geo",
	home: "geo",
	idea: "soft",
	recording: "soft",
	photo: "soft",
	music: "soft",
	movie: "soft",
	book: "soft",
	weather: "soft",
	health: "soft",
	coffee: "sticker",
	food: "sticker",
	game: "sticker",
	pet: "sticker",
	plant: "sticker",
	gift: "sticker",
	sleep: "sticker",
} satisfies Record<TaskIconId, Variant>;

// Bundle only the local URL index. The browser loads the actual artwork on demand.
const assets = import.meta.glob<string>("./task-icons/*/*.svg", {
	eager: true,
	query: "?url&no-inline",
	import: "default",
});

export function resolveTaskIcon(title: string, iconId?: unknown): TaskIconId {
	const topic = taskIconFor(title, iconId);
	return !iconId && topic === "checklist" && /会面/u.test(title) && !/核对|清单|待办/u.test(title) ? "calendar" : topic;
}

export function TaskIcon({
	title,
	iconId,
	variant,
}: {
	title: string;
	iconId?: TaskIconId | undefined;
	variant?: Variant;
}) {
	const id = resolveTaskIcon(title, iconId);
	const style = variant ?? defaults[id];
	return (
		<img
			alt=""
			draggable={false}
			data-task-icon={id}
			data-task-style={style}
			className="size-[var(--control-sm)] [[data-theme=dark]_&[data-task-style=line]]:invert [[data-theme=dark]_&[data-task-style=line]]:hue-rotate-180"
			src={assets[`./task-icons/${style}/${id}.svg`]}
		/>
	);
}
