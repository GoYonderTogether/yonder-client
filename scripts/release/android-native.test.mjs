import assert from "node:assert/strict";
import test from "node:test";
import { dynamicLibrary, verifyImports } from "./android-native.mjs";

const speech = dynamicLibrary(`
    0x01 (NEEDED) Shared library: [libc.so]
    1: 0000123 10 FUNC GLOBAL DEFAULT 10 SherpaOnnxCreateOnlineRecognizer
`);
const libc = dynamicLibrary("  1: 0000234 20 FUNC GLOBAL DEFAULT 12 memcpy@@LIBC");
const app = `
    0x01 (NEEDED) Shared library: [libsherpa-onnx-c-api.so]
    1: 0000000 0 NOTYPE GLOBAL DEFAULT UND SherpaOnnxCreateOnlineRecognizer
    2: 0000000 0 FUNC GLOBAL DEFAULT UND memcpy@LIBC
    3: 0000000 0 FUNC WEAK DEFAULT UND __cxa_thread_atexit_impl@LIBC
`;
function verify(dump) {
	const libraries = new Map([
		["libapp.so", dynamicLibrary(dump)],
		["libsherpa-onnx-c-api.so", speech],
		["libc.so", libc],
		["unrelated.so", dynamicLibrary("  1: 000a 1 FUNC GLOBAL DEFAULT 2 __gxx_personality_v0")],
	]);
	verifyImports("libapp.so", (name) => libraries.get(name));
}

test("APK resolves only reachable native symbols, including transitive and versioned exports", () => {
	verify(app);
	verify(app.replace("memcpy@LIBC", "memcpy"));
	assert.throws(() => verify(app.replace("memcpy@LIBC", "memcpy@LIBC_FUTURE")), /memcpy@LIBC_FUTURE/);
});

test("an unlinked C++ runtime rejects the APK even when the speech library is present", () => {
	assert.throws(
		() =>
			verify(`${app}
    4: 0000000 0 NOTYPE GLOBAL DEFAULT UND __gxx_personality_v0
    5: 0000000 0 NOTYPE GLOBAL DEFAULT UND _Znwm`),
		/__gxx_personality_v0, _Znwm/,
	);
	assert.throws(() => dynamicLibrary("unexpected tool output"), /No dynamic symbols/);
});
