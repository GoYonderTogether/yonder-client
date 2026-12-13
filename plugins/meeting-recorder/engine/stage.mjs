// Only pinned build inputs live here. Model data is managed separately at runtime.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const version = "2.0.4";
const github = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const cache = join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "yonder-asr", version);
const [os, arch, dest] = process.argv.slice(2);
const out = resolve(dest);
const desktop = {
	"osx-arm64": "c59422852f4af8d8efbc797785b9e0c0b09c973b2fc01020b375f33b08e71d2c",
	"osx-x64": "97f297003df573949c1d0d51cf8770f14cd672b3b861e1d86ad9d2f36cd5201f",
	"win-x64-md": "bac9be48d35c8e439d543cee2263fcd370c6feb3a1e0454aa1407b6991d9ece3",
	"win-x64-mt": "3cc576a557948d327cbc5fac0892917a5923fb59c9d1ed6b075398a092bbfaf1",
	"win-arm64-md": "ccd3947fe2abfcdea08d473c199a200aaf83dd7609900ef5f93985a78318902e",
	"win-arm64-mt": "9ce0355e37e3ea7082cf22a34e46435ca3e82c030c0af24ae4e767791e11248c",
};
function get(url, hash) {
	if (!hash) throw new Error("Unsupported ASR target");
	const target = join(cache, hash);
	const valid = (file) => existsSync(file) && createHash("sha256").update(readFileSync(file)).digest("hex") === hash;
	if (valid(target)) return target;
	const tmp = mkdtempSync(join(cache, "stage-"));
	try {
		const file = join(tmp, "archive");
		execFileSync("curl", [
			"--proto",
			"=https",
			"--proto-redir",
			"=https",
			"--fail",
			"--silent",
			"--show-error",
			"--location",
			"--connect-timeout",
			"20",
			"--max-time",
			"300",
			"--retry",
			"3",
			"-o",
			file,
			url,
		]);
		if (!valid(file)) throw new Error("ASR build dependency SHA-256 mismatch");
		if (!valid(target)) renameSync(file, target);
		return target;
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}
function extract(archive, dir) {
	mkdirSync(dir, { recursive: true });
	// Apple and Windows use bsdtar, which also supports xcframework zip files.
	execFileSync("tar", ["-xf", archive, "-C", dir]);
}
function android(abis) {
	const supported = ["arm64-v8a", "armeabi-v7a", "x86", "x86_64"];
	const libs = ["libonnxruntime.so", "libsherpa-onnx-c-api.so"];
	if (!abis.every((abi) => supported.includes(abi))) throw new Error("Unknown Android ABI");
	const input = get(
		`${github}/v${version}/sherpa-onnx-v${version}-android.tar.bz2`,
		"f173fd0253aba5a2258816a72dc2789e34f9a7ac27d29994e347adb9bdfe7305",
	);
	const tmp = mkdtempSync(join(cache, "android-"));
	try {
		extract(input, tmp);
		for (const abi of abis) {
			const lib = join(out, abi);
			mkdirSync(lib, { recursive: true });
			for (const so of libs) copyFileSync(join(tmp, "jniLibs", abi, so), join(lib, so));
		}
		// A prior emulator build must not inflate a subsequent device build.
		if (os === "jni") {
			for (const abi of supported.filter((value) => !abis.includes(value))) {
				for (const so of libs) rmSync(join(out, abi, so), { force: true });
			}
		}
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}
mkdirSync(cache, { recursive: true });
mkdirSync(out, { recursive: true });
if (os !== "jni") {
	const header = get(
		`https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v${version}/sherpa-onnx/c-api/c-api.h`,
		"584fab7e0a2e5efc2655fcf181f5949bf2fb506fbec0994c042cdf57b3ed277b",
	);
	copyFileSync(header, join(out, "c-api.h"));
}
if (os === "ios") {
	const slice = arch === "device" ? "ios-arm64" : "ios-arm64_x86_64-simulator";
	for (const [name, file, url, hash] of [
		[
			"sherpa-onnx",
			"SherpaOnnxC",
			`${github}/xcframework/sherpa-onnx-v${version}-ios-static.xcframework.zip`,
			"4a4e58ea56acfb240003cb2fcf15c88117b3afbc75e779ab7fa12c7a005c8979",
		],
		[
			"onnxruntime",
			"onnxruntime",
			"https://github.com/csukuangfj/onnxruntime-libs/releases/download/v1.28.2/onnxruntime-ios-static-xcframework-1.28.2.xcframework.zip",
			"2c2299acbb461d26d4bac4bc85985d40e7c7177ed6072703ae0846d88b0b4599",
		],
	]) {
		extract(get(url, hash), out);
		// rustc bundles ar members into the final staticlib and rejects universal
		// containers. The device ORT archive is universal even with a single slice.
		const src = join(out, `${name}.xcframework`, slice, `${file}.framework`, file);
		const dst = join(out, `lib${name}.a`);
		if (arch === "device" && name === "sherpa-onnx") copyFileSync(src, dst);
		else execFileSync("xcrun", ["lipo", src, "-thin", arch === "x86_64" ? "x86_64" : "arm64", "-output", dst]);
	}
} else if (os === "android" || os === "jni") {
	android(arch.split(","));
} else {
	const [platform, cpu, crt] = arch.split("-");
	const stem = `sherpa-onnx-v${version}-${platform}-${cpu}-static${crt ? `-${crt.toUpperCase()}-Release` : ""}-no-tts-lib`;
	extract(get(`${github}/v${version}/${stem}.tar.bz2`, desktop[arch]), out);
	process.stdout.write(join(out, stem, "lib"));
}
