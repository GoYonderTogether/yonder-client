type Stage =
	| "local-request"
	| "lan-direct-request"
	| "remote-request"
	| "native-read"
	| "source-upload"
	| "signed-download"
	| "local-first-commit"
	| "remote-first-commit";

// Observe with a PerformanceObserver or DevTools recording. Keep only the latest sample per stage.
export function startPreviewTiming(stage: Stage) {
	if (!import.meta.env.DEV || !globalThis.performance?.measure || !performance.clearMeasures) return;
	const start = performance.now();
	return () => {
		try {
			const name = `yonder.file-preview.${stage}`;
			performance.clearMeasures(name);
			performance.measure(name, { start });
		} catch {
			// Older webviews may lack User Timing Level 3.
		}
	};
}
