import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../../apps/desktop/src-tauri/", import.meta.url));
const nsis = JSON.parse(readFileSync(join(desktop, "tauri.conf.json"))).bundle.windows.nsis;
const hook = nsis.installerHooks;

test("manual Windows setup offers English and Simplified Chinese without prompting during updates", () => {
	assert.deepEqual(nsis.languages, ["English", "SimpChinese"]);
	assert.equal(nsis.displayLanguageSelector, true);
	const source = readFileSync(join(desktop, hook), "utf8");
	assert.match(
		source,
		/\$\{IfNot\} \$\{Silent\}\s+\$\{AndIf\} \$PassiveMode != 1\s+\$\{AndIf\} \$UpdateMode != 1\s+LangDLL::LangDialog/,
	);
	assert.match(source, /\$LANGUAGE == \$\{LANG_SIMPCHINESE\}\s+Abort "Yonder 安装未完成/);
	assert.match(source, /Abort "Yonder installation incomplete/);
});

test("both Windows installer configurations use the same post-install check", () => {
	assert.equal(hook, "nsis/verify-install.nsh");
	assert.match(
		readFileSync(join(desktop, "nsis/verify-authenticode.nsh"), "utf8"),
		/!include ".*\/verify-install\.nsh"/,
	);
});

const compiler = process.env.MAKENSIS || "makensis";
const skip = spawnSync(compiler, ["-VERSION"]).error?.code === "ENOENT" && "requires makensis";
test("NSIS rejects unsupported Windows before installing and verifies installed files", { skip }, (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "yonder-nsis-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	function compile(name, patch, body, overrides = "") {
		writeFileSync(
			join(cwd, "test.nsi"),
			`RequestExecutionLevel user
SilentInstall silent
Name "Yonder"
OutFile "${name}.exe"
VIProductVersion "0.3.${patch}.0"
VIAddVersionKey "FileVersion" "0.3.${patch}"
VIAddVersionKey "FileDescription" "Yonder"
VIAddVersionKey "LegalCopyright" "Yonder"
!include MUI2.nsh
!include "${join(desktop, hook)}"
Var PassiveMode
Var UpdateMode
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "Software/YonderInstallTest"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_INSTFILES
${nsis.languages.map((lang) => `!insertmacro MUI_LANGUAGE "${lang}"`).join("\n")}
${overrides}
Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd
Function un.onInit
  !insertmacro MUI_UNGETLANGUAGE
FunctionEnd
Section Uninstall
SectionEnd
!define MAINBINARYSRCPATH "current.exe"
!define MAINBINARYNAME "Yonder"
Section
StrCpy $INSTDIR "$EXEDIR"
${body}
SetErrorLevel 0
SectionEnd
`,
		);
		execFileSync(compiler, ["-V2", "test.nsi"], { cwd });
	}
	compile("current", 38873, "");
	compile("old", 38872, "");
	compile("check", 38874, "!insertmacro NSIS_HOOK_POSTINSTALL");
	compile("win7", 38874, "", `!define /ReDef AtLeastWin10 '"" LogicLib_AlwaysFalse ""'`);
	compile("win32", 38874, "", `!define /ReDef RunningX64 '"" LogicLib_AlwaysFalse ""'`);
	if (process.platform !== "win32") return t.diagnostic("Compiled only. Execution requires Windows.");
	const check = (name = "check") => spawnSync(join(cwd, `${name}.exe`), [], { cwd, timeout: 10000 }).status;
	assert.equal(check("win7"), 1633);
	assert.equal(check("win32"), 1633);
	copyFileSync(join(cwd, "current.exe"), join(cwd, "Yonder.exe"));
	assert.equal(check(), 2);
	writeFileSync(join(cwd, "uninstall.exe"), "partial");
	assert.equal(check(), 2);
	copyFileSync(join(cwd, "old.exe"), join(cwd, "uninstall.exe"));
	assert.equal(check(), 2);
	copyFileSync(join(cwd, "check.exe"), join(cwd, "uninstall.exe"));
	assert.equal(check(), 0);
	copyFileSync(join(cwd, "check.exe"), join(cwd, "Yonder.exe"));
	assert.equal(check(), 2);
});
