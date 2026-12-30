// Polyfills for post-ES2020 runtime APIs used by the app, site, and UI dependencies
// so older Chromium/Edge (80+), Firefox (78+), Safari (14+), and embedded WebViews
// can load and execute public pages and the web app without crashing.

function defineMethod(target: object, name: string, value: (...args: never[]) => unknown) {
	Object.defineProperty(target, name, {
		value,
		writable: true,
		configurable: true,
		enumerable: false,
	});
}

function toIntegerOrInfinity(value: unknown): number {
	const num = Number(value);
	if (Number.isNaN(num) || num === 0) return 0;
	return Math.trunc(num);
}

function formatUuidV4(bytes: Uint8Array): string {
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function createTimeoutError(): Error {
	if (typeof DOMException === "function") {
		try {
			return new DOMException("The operation timed out.", "TimeoutError");
		} catch {
			// Fall back to a plain Error if DOMException construction is restricted.
		}
	}
	const error = new Error("The operation timed out.");
	error.name = "TimeoutError";
	return error;
}

export function installBrowserCompat() {
	// WebView2 < 120 lacks URL.canParse, which markdown renderers call while rendering links.
	if (typeof URL !== "undefined" && typeof URL.canParse !== "function") {
		URL.canParse = (url: string | URL, base?: string | URL) => {
			try {
				new URL(url, base);
				return true;
			} catch {
				return false;
			}
		};
	}

	// Edge/Chrome < 93, Safari < 15.4, Firefox < 92.
	if (typeof Object.hasOwn !== "function") {
		Object.hasOwn = (object: object, property: PropertyKey): boolean => {
			if (object === null || object === undefined) {
				throw new TypeError("Cannot convert undefined or null to object");
			}
			return Object.prototype.hasOwnProperty.call(Object(object), property);
		};
	}

	// Edge/Chrome < 92, Safari < 15.4, Firefox < 90.
	if (typeof Array.prototype.at !== "function") {
		defineMethod(Array.prototype, "at", function at<T>(this: ArrayLike<T>, index: number) {
			const len = this.length >>> 0;
			const relativeIndex = toIntegerOrInfinity(index);
			const k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
			if (k < 0 || k >= len) return undefined;
			return this[k];
		});
	}

	if (typeof String.prototype.at !== "function") {
		defineMethod(String.prototype, "at", function at(this: string, index: number) {
			const str = String(this);
			const len = str.length;
			const relativeIndex = toIntegerOrInfinity(index);
			const k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
			if (k < 0 || k >= len) return undefined;
			return str.charAt(k);
		});
	}

	// Edge/Chrome < 97, Safari < 15.4, Firefox < 104.
	if (typeof Array.prototype.findLast !== "function") {
		defineMethod(Array.prototype, "findLast", function findLast<
			T,
		>(this: ArrayLike<T>, predicate: (value: T, index: number, obj: ArrayLike<T>) => unknown, thisArg?: unknown) {
			if (typeof predicate !== "function") {
				throw new TypeError(`${String(predicate)} is not a function`);
			}
			const len = this.length >>> 0;
			for (let k = len - 1; k >= 0; k--) {
				const value = this[k] as T;
				if (predicate.call(thisArg, value, k, this)) return value;
			}
			return undefined;
		});
	}

	if (typeof Array.prototype.findLastIndex !== "function") {
		defineMethod(Array.prototype, "findLastIndex", function findLastIndex<
			T,
		>(this: ArrayLike<T>, predicate: (value: T, index: number, obj: ArrayLike<T>) => unknown, thisArg?: unknown) {
			if (typeof predicate !== "function") {
				throw new TypeError(`${String(predicate)} is not a function`);
			}
			const len = this.length >>> 0;
			for (let k = len - 1; k >= 0; k--) {
				if (predicate.call(thisArg, this[k] as T, k, this)) return k;
			}
			return -1;
		});
	}

	// Edge/Chrome < 110, Safari < 16, Firefox < 115.
	if (typeof Array.prototype.toReversed !== "function") {
		defineMethod(Array.prototype, "toReversed", function toReversed<T>(this: ArrayLike<T>) {
			const len = this.length >>> 0;
			const result = new Array<T>(len);
			for (let k = 0; k < len; k++) {
				result[k] = this[len - 1 - k] as T;
			}
			return result;
		});
	}

	if (typeof Array.prototype.toSorted !== "function") {
		defineMethod(Array.prototype, "toSorted", function toSorted<
			T,
		>(this: ArrayLike<T>, compareFn?: (a: T, b: T) => number) {
			if (compareFn !== undefined && typeof compareFn !== "function") {
				throw new TypeError("The comparison function must be either a function or undefined");
			}
			return Array.from(this).sort(compareFn);
		});
	}

	// Edge/Chrome < 85, Safari < 13.1, Firefox < 77.
	if (typeof String.prototype.replaceAll !== "function") {
		defineMethod(
			String.prototype,
			"replaceAll",
			function replaceAll(
				this: string,
				searchValue: string | RegExp,
				replaceValue: string | ((substring: string, ...args: unknown[]) => string),
			) {
				const str = String(this);
				if (searchValue instanceof RegExp) {
					if (!searchValue.global) {
						throw new TypeError("String.prototype.replaceAll called with a non-global RegExp argument");
					}
					return str.replace(searchValue, replaceValue as string);
				}
				const search = String(searchValue);
				const isCallable = typeof replaceValue === "function";
				if (search === "") {
					const replacement = isCallable ? replaceValue : () => String(replaceValue);
					let result = replacement("", 0, str);
					for (let i = 0; i < str.length; i++) {
						result += (str[i] ?? "") + replacement("", i + 1, str);
					}
					return result;
				}
				if (!isCallable) {
					return str.split(search).join(String(replaceValue));
				}
				let result = "";
				let position = 0;
				while (position <= str.length) {
					const found = str.indexOf(search, position);
					if (found === -1) {
						result += str.slice(position);
						break;
					}
					result += str.slice(position, found) + replaceValue(search, found, str);
					position = found + search.length;
				}
				return result;
			},
		);
	}

	// Edge/Chrome < 92, Safari < 15.4, Firefox < 95.
	if (
		typeof crypto !== "undefined" &&
		typeof crypto.getRandomValues === "function" &&
		typeof crypto.randomUUID !== "function"
	) {
		try {
			Object.defineProperty(crypto, "randomUUID", {
				value: () => formatUuidV4(crypto.getRandomValues(new Uint8Array(16))),
				writable: true,
				configurable: true,
			});
		} catch {
			// Skip if the host environment exposes a non-extensible Crypto instance.
		}
	}

	// Edge/Chrome < 103, Safari < 16, Firefox < 100.
	if (
		typeof AbortSignal !== "undefined" &&
		typeof AbortController === "function" &&
		typeof AbortSignal.timeout !== "function"
	) {
		try {
			Object.defineProperty(AbortSignal, "timeout", {
				value: (milliseconds: number) => {
					const controller = new AbortController();
					setTimeout(() => controller.abort(createTimeoutError()), milliseconds);
					return controller.signal;
				},
				writable: true,
				configurable: true,
			});
		} catch {
			// Skip if AbortSignal cannot be extended in this environment.
		}
	}
}

installBrowserCompat();
