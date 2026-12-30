/**
 * Thin native bridge for iOS WKWebView IME lifecycle.
 * The host (KeyboardFollow.mm) invokes UITextInput's unmarkText on WKContentView.
 */
export function resetIosIme(): void {
	(
		window as unknown as {
			webkit?: { messageHandlers?: { yonderImeReset?: { postMessage: (value: null) => void } } };
		}
	).webkit?.messageHandlers?.yonderImeReset?.postMessage(null);
}
