// Check the arm64 APK's strong imports against its DT_NEEDED graph and Android's API 24 stubs.
// A present, signed .so can still fail System.loadLibrary before the first screen.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function dynamicLibrary(dump) {
	const needed = [...dump.matchAll(/\(NEEDED\).*?\[([^\]]+)\]/gu)].map((row) => row[1]);
	const imports = new Set();
	const exports = new Set();
	for (const match of dump.matchAll(
		/^\s*\d+:\s+\S+\s+\S+\s+\S+\s+(GLOBAL|WEAK)\s+(?:DEFAULT|PROTECTED)\s+(\S+)\s+(\S+)/gmu,
	)) {
		const [, binding, index, symbol] = match;
		if (index === "UND") {
			if (binding === "GLOBAL") imports.add(symbol);
		} else {
			exports.add(symbol.replace("@@", "@"));
			if (symbol.includes("@@")) exports.add(symbol.split("@@")[0]);
		}
	}
	if (!exports.size && !imports.size) throw new Error("No dynamic symbols found");
	return { needed, imports, exports };
}

export function verifyImports(name, library) {
	const root = library(name);
	const dependencies = new Set(root.needed);
	const missing = new Set(root.imports);
	for (const dependency of dependencies) {
		const provider = library(dependency);
		for (const symbol of provider.exports) missing.delete(symbol);
		for (const nested of provider.needed) dependencies.add(nested);
	}
	if (missing.size) throw new Error(`${name}: unresolved imports: ${[...missing].join(", ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [, , bin, apk] = process.argv;
	const prefix = "lib/arm64-v8a/";
	const entries = execFileSync("unzip", ["-Z1", apk], { encoding: "utf8" })
		.split("\n")
		.filter((entry) => entry.startsWith(prefix) && entry.endsWith(".so"))
		.map((entry) => entry.slice(prefix.length));
	const cache = new Map();
	const library = (name) => {
		if (cache.has(name)) return cache.get(name);
		if (!/^lib[\w.+-]+\.so$/u.test(name)) throw new Error(`Invalid dependency: ${name}`);
		const bundled = entries.includes(name);
		const stub = join(bin, "../sysroot/usr/lib/aarch64-linux-android/24", name);
		if (!bundled && !existsSync(stub)) throw new Error(`APK missing native dependency: ${name}`);
		const input = bundled
			? execFileSync("unzip", ["-p", apk, prefix + name], { maxBuffer: 128 * 1024 * 1024 })
			: undefined;
		const dump = execFileSync(join(bin, "llvm-readelf"), ["-h", "-d", "--dyn-syms", "-W", bundled ? "-" : stub], {
			encoding: "utf8",
			input,
			maxBuffer: 16 * 1024 * 1024,
		});
		if (!/Machine:\s+AArch64/u.test(dump)) throw new Error(`Wrong ABI: ${name}`);
		const parsed = dynamicLibrary(dump);
		cache.set(name, parsed);
		return parsed;
	};
	for (const name of ["libyonder_desktop_lib.so", "libsherpa-onnx-c-api.so", "libonnxruntime.so"]) {
		if (!entries.includes(name)) throw new Error(`APK missing ${name}`);
	}
	for (const name of entries) verifyImports(name, library);
	console.log(`Verified ELF dependencies and imports of ${entries.length} arm64 libraries (API 24).`);
}
