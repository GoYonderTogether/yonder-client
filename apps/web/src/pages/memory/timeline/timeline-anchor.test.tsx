// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { TimelineDaySection } from "./timeline-cards.tsx";
import type { TimelineDay } from "./timeline-types.ts";

/** A day whose one step is cited from elsewhere; the step's own id is what the jump lands on. */
const day: TimelineDay = {
	date: "2026-11-28",
	events: [
		{
			part: "morning",
			headline: "You spent the morning at a forum",
			major: true,
			span: { id: "forum", startsAt: "2026-11-28T08:30:00", endsAt: "2026-11-28T12:05:00" },
			steps: [
				{ at: "08:55", kind: "talk", text: "Got into the hall", entryId: "step-in" },
				{ at: "09:07", kind: "talk", text: "The talk began", entryId: "step-talk" },
			],
		},
	],
};

test("a cited span and each of its visible steps have separate anchors", () => {
	render(<TimelineDaySection day={day} />);
	expect(document.getElementById("memory-entry-forum")).not.toBeNull();
	expect(document.getElementById("memory-entry-step-in")).not.toBeNull();
	expect(document.getElementById("memory-entry-step-talk")).not.toBeNull();
});

test("an entry card is still the one a cited line lands on", () => {
	render(
		<TimelineDaySection
			day={{
				date: "2026-11-28",
				events: [
					{
						part: "evening",
						headline: "You sent your dad a screenshot",
						major: true,
						steps: [],
					},
				],
			}}
		/>,
	);
	// Without an entry there is no id to land on, so nothing is invented.
	expect(document.querySelector('[id^="memory-entry-"]')).toBeNull();
});
