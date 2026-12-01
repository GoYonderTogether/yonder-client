import { readFile } from "node:fs/promises";

export async function loadScenes() {
	const ids = new Set();
	const titles = new Set();
	const scenes = [];
	for (const source of ["qq", "wechat"]) {
		const data = JSON.parse(await readFile(new URL(`./${source}.json`, import.meta.url), "utf8"));
		if (!Array.isArray(data)) throw new Error(`${source}: expected an array of group scenes`);
		for (const scene of data) {
			const { id, title, topic, bot, people, messages } = scene;
			const label = `${source}/${id}`;
			if (!/^[a-z0-9][a-z0-9-]+$/.test(id) || ids.has(id)) throw new Error(`${label}: invalid or duplicate ID`);
			if (!inRange(title, 80) || titles.has(title) || !inRange(topic, 500)) {
				throw new Error(`${label}: invalid group title or scene description`);
			}
			if (!inRange(bot?.name, 40) || !inRange(bot?.brief, 1800)) throw new Error(`${label}: invalid Bot profile`);
			if (
				!Array.isArray(people) ||
				people.length < 3 ||
				new Set(people).size !== people.length ||
				!people.every((name) => inRange(name, 40))
			) {
				throw new Error(`${label}: expected three or more distinct named people`);
			}
			if (
				!Array.isArray(messages) ||
				messages.length < 21 ||
				new Set(messages.map((entry) => entry?.[0])).size !== people.length ||
				!messages.every(
					(entry) =>
						Array.isArray(entry) &&
						entry.length === 2 &&
						Number.isInteger(entry[0]) &&
						entry[0] >= 0 &&
						entry[0] < people.length &&
						inRange(entry[1], 8000),
				)
			) {
				throw new Error(`${label}: expected 21+ valid messages with every role represented`);
			}
			ids.add(id);
			titles.add(title);
			scenes.push({ ...scene, source });
		}
	}
	if (scenes.length < 28) throw new Error("Expected at least 28 visible QQ and WeChat groups");
	return scenes;
}

function inRange(text, max) {
	return typeof text === "string" && text.trim().length > 0 && [...text].length <= max;
}
