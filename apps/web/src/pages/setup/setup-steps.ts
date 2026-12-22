/**
 * First-run setup separated cleanly into two layers:
 * 1. Account-level (`bot`): activate & name your AI assistant (zero human profile form — your
 *    assistant gets to know you naturally in chat).
 * 2. Device-level (`connect`): opt-in to this device's highest-value connectors, shown only where
 *    the current device actually has connectable capabilities.
 */
export const SETUP_STEPS = ["bot", "connect"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export function isSetupStep(value: string | undefined): value is SetupStep {
	return (SETUP_STEPS as readonly string[]).includes(value ?? "");
}

/** The steps this device really has: connecting is dropped when nothing can be connected here. */
export function stepsFor(canConnect: boolean): readonly SetupStep[] {
	return canConnect ? SETUP_STEPS : SETUP_STEPS.filter((step) => step !== "connect");
}

/** The step after `step`, or null when the flow ends and the app opens. */
export function nextStep(step: SetupStep, canConnect: boolean): SetupStep | null {
	const steps = stepsFor(canConnect);
	return steps[steps.indexOf(step) + 1] ?? null;
}

/** The step before `step`, or null on the first one. */
export function previousStep(step: SetupStep, canConnect: boolean): SetupStep | null {
	const steps = stepsFor(canConnect);
	return steps[steps.indexOf(step) - 1] ?? null;
}

export const setupPath = (step: SetupStep) => `/setup/${step}`;
