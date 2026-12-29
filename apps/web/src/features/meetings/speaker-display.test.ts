import { parseMeetingTranscript } from "@yonder/protocol";
import { expect, test } from "vitest";
import { liveTranscriptEntries } from "./live-transcript.ts";
import { speakerDisplay } from "./speaker-display.ts";

const first = { batch: "1", number: "1" };
const text = "00:00:01.000–00:00:02.400 第1段说话人1：哦。\n00:00:02.400–00:00:04.400 第1段说话人2：再说一遍。";

test("live and archived readers leave an isolated filler editable without displaying a spurious identity", () => {
	const live = liveTranscriptEntries(text);
	expect(speakerDisplay(live)(first)).toBe("quiet");
	expect(live[0]).toEqual({
		kind: "speech",
		index: 0,
		timing: { speaker: first, startMs: 1000, endMs: 2400 },
		text: "哦。",
	});
	const saved = parseMeetingTranscript(text);
	expect(speakerDisplay(saved)(first)).toBe("quiet");
	expect(speakerDisplay(saved, [{ text: "[00:01] 说话人 2 → 说话人 1 · 哦。" }])(first)).toBe("number");
	expect(speakerDisplay(saved.slice(0, 1))(first)).toBe("number");
	expect(
		speakerDisplay(parseMeetingTranscript(`${text}\n00:00:05.000–00:00:06.000 第1段说话人1：没问题。`))(first),
	).toBe("number");
	const scoped = speakerDisplay(parseMeetingTranscript(`${text}\n00:00:05.000–00:00:06.000 第2段说话人1：没问题。`));
	expect(scoped(first)).toBe("quiet");
	expect(scoped({ batch: "2", number: "1" })).toBe("scoped");
});

test.each(["对。", "不。", "可以。", "嗯。", "哦？", "啊！", "哦，我同意。"])(
	"keeps short replies and questions: %s",
	(reply) => {
		expect(speakerDisplay(liveTranscriptEntries(text.replace("哦。", reply)))(first)).toBe("number");
	},
);
