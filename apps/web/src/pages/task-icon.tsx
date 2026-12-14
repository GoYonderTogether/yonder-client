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

export function taskIconUrl(id: TaskIconId, style: Variant = defaults[id]) {
	return assets[`./task-icons/${style}/${id}.svg`];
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
	const id = taskIconFor(title, iconId);
	const style = variant ?? defaults[id];
	return (
		<img
			alt=""
			draggable={false}
			data-task-icon={id}
			data-task-style={style}
			className="size-[var(--control-sm)] [[data-theme=dark]_&[data-task-style=line]]:invert [[data-theme=dark]_&[data-task-style=line]]:hue-rotate-180"
			src={taskIconUrl(id, style)}
		/>
	);
}
