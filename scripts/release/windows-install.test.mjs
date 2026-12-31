import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../../apps/desktop/src-tauri/", import.meta.url));
const config = JSON.parse(readFileSync(join(desktop, "tauri.conf.json")));
const nsis = config.bundle.windows.nsis;
const hook = nsis.installerHooks;

test("manual Windows setup offers English and Simplified Chinese without prompting during updates", () => {
	assert.deepEqual(nsis.languages, ["English", "SimpChinese"]);
	assert.equal(nsis.displayLanguageSelector, true);
	const source = readFileSync(join(desktop, hook), "utf8");
	assert.match(
		source,
		/\$\{IfNot\} \$\{Silent\}\s+\$\{AndIf\} \$PassiveMode != 1\s+\$\{AndIf\} \$UpdateMode != 1\s+LangDLL::LangDialog/,
	);
	assert.match(source, /\$LANGUAGE == \$\{LANG_SIMPCHINESE\}\s+Abort "\$\{PRODUCTNAME\}安装未完成/);
	assert.match(source, /Abort "\$\{PRODUCTNAME\} installation incomplete/);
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
	const cwd = mkdtempSync(join(tmpdir(), "Yonder 中文 (x86) -"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	function compile(name, patch, body, overrides = "") {
		writeFileSync(
			join(cwd, "test.nsi"),
			`RequestExecutionLevel user
SilentInstall silent
Name "${config.productName}"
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
!define PRODUCTNAME "${config.productName}"
!define MANUKEY "Software\\YonderInstallTest"
!define MANUPRODUCTKEY "\${MANUKEY}\\\${PRODUCTNAME}"
!define UNINSTKEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\${PRODUCTNAME}"
!define MUI_LANGDLL_REGISTRY_KEY "\${MANUPRODUCTKEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"
!insertmacro MUI_PAGE_WELCOME
!if "\${UNINSTKEY}" != "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Yonder"
  !error "lost previous uninstall record"
!endif
!if "\${MANUPRODUCTKEY}" != "Software\\YonderInstallTest\\Yonder"
  !error "lost previous location"
!endif
!if "\${MUI_LANGDLL_REGISTRY_KEY}" != "\${MANUPRODUCTKEY}"
  !error "lost previous language"
!endif
; This fixture only works with temporary files. Never touch live shortcuts.
!macro IsShortcutTarget PATH TARGET
  Push 0
!macroend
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
  !insertmacro NSIS_HOOK_PREUNINSTALL
SectionEnd
!define MAINBINARYSRCPATH "current.exe"
!define MAINBINARYNAME "Yonder"
Section
StrCpy $INSTDIR "$EXEDIR"
SetOutPath "$INSTDIR"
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
	// Reproduce a previous uninstaller leaving bsk.exe in place. Share read and
	// delete (5) to allow renaming, then share read only (1) to block both.
	const helper = String.raw`$INSTDIR\browser-skill\bsk.exe`;
	const replace = String.raw`File "/oname=browser-skill\bsk.exe" "current.exe"`;
	function upgrade(share, copy = replace) {
		return `
System::Call 'kernel32::CreateFileW(w "${helper}", i 0x80000000, i ${share}, p 0, i 3, i 0, p 0) p.r4'
IntCmp $4 -1 0 handle_open handle_open
SetErrorLevel 33
Abort
handle_open:
!insertmacro NSIS_HOOK_PREINSTALL
${copy}
System::Call 'kernel32::CloseHandle(p r4)'
!insertmacro NSIS_HOOK_POSTINSTALL`;
	}
	compile("upgrade", 38874, upgrade(5));
	compile("locked", 38874, upgrade(1));
	compile("missing", 38874, upgrade(5, ""));
	compile("clean", 38874, `!insertmacro NSIS_HOOK_PREINSTALL\n${replace}\n!insertmacro NSIS_HOOK_POSTINSTALL`);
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
	const dir = join(cwd, "browser-skill");
	mkdirSync(dir);
	const file = join(dir, "bsk.exe");
	const old = readFileSync(join(cwd, "old.exe"));
	const current = readFileSync(join(cwd, "current.exe"));
	assert.equal(check("clean"), 0);
	assert.deepEqual(readFileSync(file), current);
	writeFileSync(file, old);
	assert.equal(check("locked"), 32);
	assert.deepEqual(readFileSync(file), old);
	assert.equal(check("missing"), 2);
	assert.deepEqual(readFileSync(file), old);
	writeFileSync(join(dir, "bsk.exe.yonder-123.old"), old);
	assert.equal(check("upgrade"), 0);
	assert.deepEqual(readFileSync(file), current);
	assert.deepEqual(readdirSync(dir), ["bsk.exe"]);
	copyFileSync(join(cwd, "check.exe"), join(cwd, "Yonder.exe"));
	assert.equal(check(), 2);
});
