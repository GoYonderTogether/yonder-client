// The native bridge calls this fixed dispatcher with serialized data only.
(request, showEffect) => {
	if (window.location.origin !== request.origin) return null;
	const controls = 'a[href], button, input, textarea, select, [role="button"], [role="link"]';
	const sensitive =
		/pass(?:word|code|key)|one[- ]?time|otp|mfa|2fa|captcha|challenge|cv[cv]|card.?number|security.?code|用户名|密码|口令|验证码|银行卡/iu;
	const visibleText = (node) => {
		// biome-ignore lint/performance/useDomNodeTextContent: Keep non-rendered label text out of the snapshot.
		return node.innerText;
	};
	const label = (element) =>
		element.getAttribute("aria-label") ||
		Array.from(element.labels || [], visibleText).join(" ") ||
		element.getAttribute("placeholder") ||
		visibleText(element) ||
		"";
	const hidden = (element) =>
		!element?.isConnected ||
		!element.getClientRects().length ||
		element.closest("[hidden], [inert], [aria-hidden=true]") ||
		getComputedStyle(element).visibility !== "visible";
	const protectedField = (element) => {
		const type = element.getAttribute("type") || "";
		const autocomplete = element.getAttribute("autocomplete") || "";
		return (
			/^(password|file|hidden)$/i.test(type) ||
			/(?:^|\s)(username|cc-[\w-]+)/i.test(autocomplete) ||
			sensitive.test(`${type} ${autocomplete} ${element.getAttribute("name") || ""} ${element.id} ${label(element)}`)
		);
	};
	const restrictedForm = (form) =>
		Array.from(form.elements || []).some((element) => element.type !== "hidden" && protectedField(element));
	const restricted = (element) => protectedField(element) || (element.form && restrictedForm(element.form));
	const refsKey = "__yonderTaskBrowserRefs";
	const shorten = (text, size) => Array.from(text).slice(0, size).join("");
	const normalize = (text) => text.replace(/\s+/gu, " ").trim();
	if (request.operation === "observe") {
		const root = request.ref ? window[refsKey]?.get(request.ref)?.deref() : document.body;
		if (!root?.isConnected || (request.ref && (hidden(root) || restricted(root)))) return null;
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const chunks = [];
		let bytes = 0;
		let truncated = false;
		let visited = 0;
		const encoder = new TextEncoder();
		while (walker.nextNode()) {
			if (++visited > 5000) {
				truncated = true;
				break;
			}
			const node = walker.currentNode;
			const element = node.parentElement;
			if (
				!element ||
				hidden(element) ||
				element.closest("input, textarea, select, [contenteditable], script, style, noscript")
			)
				continue;
			const form = element.closest("form");
			if (form && restrictedForm(form)) continue;
			const text = normalize(node.textContent || "");
			if (!text || sensitive.test(text)) continue;
			const count = encoder.encode(text).byteLength + 1;
			if (bytes + count > 65536) {
				truncated = true;
				break;
			}
			chunks.push(text);
			bytes += count;
		}
		const result = { text: chunks.join("\n"), truncated };
		if (request.mode === "snapshot") {
			const map = new Map();
			const elements = [];
			const candidates = root.querySelectorAll(controls);
			const add = (element) => {
				if (hidden(element) || restricted(element) || element.disabled) return;
				const role = element.matches("a,[role=link]")
					? "link"
					: element.matches("button,[role=button]")
						? "button"
						: element.matches("select")
							? "combobox"
							: element.matches("input[type=checkbox]")
								? "checkbox"
								: element.matches("input[type=radio]")
									? "radio"
									: "textbox";
				const ref = `${request.generation}_${elements.length + 1}`;
				map.set(ref, new WeakRef(element));
				elements.push({ ref, role, name: shorten(normalize(label(element)), 120) });
			};
			if (root.matches(controls)) add(root);
			for (let index = 0; index < candidates.length; index++) {
				if (index >= 5000 || elements.length >= 400) {
					result.truncated = true;
					break;
				}
				add(candidates[index]);
			}
			Object.defineProperty(window, refsKey, { value: map, configurable: true });
			result.elements = elements;
		}
		return JSON.stringify(result);
	}
	const effect = (rect, direction) => {
		if (!request.visual) return;
		try {
			showEffect(rect, direction);
		} catch {
			/* Page feedback must never change an action receipt. */
		}
	};
	if (request.action === "scroll" || request.action === "press") {
		const before = window.scrollY;
		const key = request.key;
		if (key === "Home" || key === "End") {
			window.scrollTo({ top: key === "Home" ? 0 : document.documentElement.scrollHeight, behavior: "instant" });
		} else {
			const top = request.action === "scroll" ? request.deltaY : (key === "PageUp" ? -1 : 1) * window.innerHeight;
			window.scrollBy({ top, behavior: "instant" });
		}
		const change = window.scrollY - before;
		if (change) effect(null, change);
		return JSON.stringify({ ok: true, performed: change !== 0 });
	}
	const element = window[refsKey]?.get(request.ref)?.deref();
	if (!element || hidden(element) || restricted(element) || element.disabled || !element.matches(controls)) return null;
	const targetRect = () => {
		if (!request.visual) return null;
		try {
			element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
			return element.getBoundingClientRect();
		} catch {
			return null;
		}
	};
	let target;
	if (request.action === "click") {
		if (element.matches("a[download]")) return null;
		target = targetRect();
		if (element.matches('a[target="_blank"]')) window.location.assign(element.href);
		else element.click();
	} else if (request.action === "fill") {
		if (
			element.readOnly ||
			!element.matches(
				'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="tel"], input[type="number"]',
			)
		)
			return null;
		target = targetRect();
		const prototype = element.matches("textarea") ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
		Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, request.value);
		element.dispatchEvent(new Event("input", { bubbles: true }));
		element.dispatchEvent(new Event("change", { bubbles: true }));
	} else if (request.action === "select") {
		if (
			!element.matches("select") ||
			!Array.from(element.options).some((option) => !option.disabled && option.value === request.value)
		)
			return null;
		target = targetRect();
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(element, request.value);
		element.dispatchEvent(new Event("input", { bubbles: true }));
		element.dispatchEvent(new Event("change", { bubbles: true }));
	} else if (request.action === "hover") {
		target = targetRect();
		element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
	} else if (request.action === "focus") {
		if (typeof element.focus !== "function") return null;
		if (document.activeElement === element) return JSON.stringify({ ok: true, performed: false });
		element.focus();
		if (document.activeElement !== element) return null;
		target = targetRect();
	} else if (request.action === "blur") {
		if (typeof element.blur !== "function") return null;
		const focussed = document.activeElement === element;
		element.blur();
		if (!focussed) return JSON.stringify({ ok: true, performed: false });
		if (document.activeElement === element) return null;
		if (request.visual) target = element.getBoundingClientRect();
	} else if (request.action === "scroll_to") {
		const before = element.getBoundingClientRect();
		element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
		const after = element.getBoundingClientRect();
		if (before.x === after.x && before.y === after.y) return JSON.stringify({ ok: true, performed: false });
		if (request.visual) target = after;
	} else {
		return null;
	}
	if (target) effect(target, 0);
	return JSON.stringify({ ok: true, performed: true });
};
