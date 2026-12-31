#!/bin/bash
# 本机一键把小未 iOS 装到自己的 iPhone，不经过 TestFlight。
#
# TestFlight 只能装 Apple 已经处理完、且分组正常的构建；内测账号一旦卡在 INVITED（见
# 2026-11/12 的账号级故障），上传进 TestFlight 的包对本机就是不可用的。这条路径改用
# Xcode 自动管理的开发签名，直接 `devicectl` 安装，和 App Store 分发完全无关。
#
# 用法（在仓库任意位置执行）：
#   scripts/dev/ios-install.sh                 查询：设备、已装版本、最新构建号、签名材料
#   scripts/dev/ios-install.sh build           只构建，产出 ipa 并打印路径
#   scripts/dev/ios-install.sh install         构建并安装到手机（默认设备，或 --device）
#   scripts/dev/ios-install.sh install --no-build   用上次的 ipa 直接装
#   scripts/dev/ios-install.sh install --launch 装完顺带启动
#   scripts/dev/ios-install.sh build --release  编 release 配置（默认 debug，调试更快）
#
# 选项：
#   --device <udid|名称片段>   多台真机时指定。默认取唯一一台已配对、且打开开发者模式的手机。
#   --no-build                 install 时跳过构建，直接用 build/last.ipa
#   --launch                   install 后 `devicectl device process launch`
#   --release                  构建用 release 配置
#   --version <0.3.YYMMDDNN>   覆盖版本号（默认取 tauri.conf.json 的 version）
#
# 前置条件（只需一次）：
#   - 手机已解锁、信任这台 Mac，设置 → 隐私与安全性 → 开发者模式 已打开。
#   - Xcode → Settings → Accounts 登录团队 D4UZU32UN9 的 Apple ID（自动管理签名）。
#   - 前端产物：脚本会自己跑 `npm run build`（Web dist 是 iOS 包的资源）。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DESKTOP="$ROOT/apps/desktop"
TAURI_CONF="$DESKTOP/src-tauri/tauri.conf.json"
RUST_TOOLCHAIN="${YONDER_RUST_TOOLCHAIN:-1.99.0}"
BUILD_DIR="$DESKTOP/src-tauri/gen/apple/build/arm64"
IPA="$BUILD_DIR/$(node -p 'require(process.argv[1]).productName' "$TAURI_CONF").ipa"
LAUNCH_BUNDLE="net.yonderbot.app"

action="${1:-query}"
[ $# -gt 0 ] && shift || true

device_wanted=""
do_build=1
do_launch=0
configuration="debug"
version_override=""
bundle_id_override=""
app_name_override=""
glass_variant=""
dev_api_url=""

while [ $# -gt 0 ]; do
	case "$1" in
	--device) device_wanted="${2:?--device 需要一个值}"; shift 2 ;;
	--no-build) do_build=0; shift ;;
	--launch) do_launch=1; shift ;;
	--release) configuration="release"; shift ;;
	--version) version_override="${2:?--version 需要一个值}"; shift 2 ;;
	--bundle-id) bundle_id_override="${2:?--bundle-id 需要一个值}"; shift 2 ;;
	--app-name) app_name_override="${2:?--app-name 需要一个值}"; shift 2 ;;
	--variant) glass_variant="${2:?--variant 需要一个值}"; shift 2 ;;
	--dev-api) dev_api_url="${2:?--dev-api 需要一个值}"; shift 2 ;;
	*) echo "未知参数：$1" >&2; exit 2 ;;
	esac
done

[ -n "$bundle_id_override" ] && LAUNCH_BUNDLE="$bundle_id_override"

die() { echo "错误：$*" >&2; exit 1; }

read_config_version() {
	python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$TAURI_CONF"
}

# 从问题描述里挑出唯一的真机。模拟器、未配对、没开开发者模式的都不算。
pick_device() {
	local json
	json="$(mktemp -t yonder-devs)"
	trap 'rm -f "$json"' RETURN
	xcrun devicectl list devices --json-output "$json" >/dev/null 2>&1 || die "devicectl 无法列出设备"
	python3 -I - "$json" "$device_wanted" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
wanted = sys.argv[2].lower()
found = []
for dev in data["result"]["devices"]:
    hardware = dev.get("hardwareProperties", {})
    props = dev.get("deviceProperties", {})
    conn = dev.get("connectionProperties", {})
    if hardware.get("reality") != "physical":
        continue
    if conn.get("pairingState") != "paired":
        continue
    if props.get("developerModeStatus") != "enabled":
        continue
    udid = hardware.get("udid") or ""
    name = props.get("name") or ""
    if wanted and wanted not in udid.lower() and wanted not in name.lower():
        continue
    found.append({"udid": udid, "name": name, "os": props.get("osVersionNumber") or "?", "connected": conn.get("tunnelState")})
if not found:
    sys.exit("没有可用的真机：需要已配对、已打开开发者模式，并用 --device 指到正确的一台" if not wanted else f"没有匹配 {wanted} 的真机")
if len(found) > 1 and not wanted:
    sys.exit("找到多台真机，请用 --device 指定：\n" + "\n".join(f"  {d['udid']}  {d['name']}" for d in found))
print("\t".join([found[0]["udid"], found[0]["name"], found[0]["os"], str(found[0]["connected"])]))
PY
}

installed_version() {
	xcrun devicectl device info apps --device "$1" --bundle-id "$LAUNCH_BUNDLE" 2>/dev/null |
		awk -v id="$LAUNCH_BUNDLE" '$1 ~ /^[A-Za-z]/ && $2 == id { print $3, $4 }'
}

latest_build_number() {
	git -C "$ROOT" ls-remote --tags origin 'v0.*' 2>/dev/null |
		awk -F/ '{print $NF}' | grep -E '^v0\.' | sed 's/^v//' | sort -V | tail -1
}

signing_identities() {
	security find-identity -v -p codesigning 2>/dev/null | grep -c "Apple Development" || true
}

cmd_query() {
	local device
	device="$(pick_device)" || exit 1
	IFS=$'\t' read -r udid name os tunnel <<<"$device"
	echo "手机     : $name"
	echo "UDID     : $udid"
	echo "系统     : iOS $os"
	echo "连接     : ${tunnel:-unknown}"
	local installed
	installed="$(installed_version "$udid" || true)"
	echo "已装版本 : ${installed:-（未安装）}"
	echo "本地配置 : $(read_config_version)"
	echo "最新 tag : $(latest_build_number || echo '（无）')"
	echo "开发证书 : $(signing_identities) 个"
	echo "ipa      : $([ -f "$IPA" ] && stat -f '%z bytes %Sm' -t '%Y-%m-%d %H:%M' "$IPA" || echo '（还没有构建）')"
	echo
	echo "下一步： scripts/dev/ios-install.sh install${device_wanted:+ --device $device_wanted}"
}

build_config() {
	node - "$TAURI_CONF" "$1" "$LAUNCH_BUNDLE" "$2" "$dev_api_url" <<'JS'
const [file, version, identifier, bundleVersion, api] = process.argv.slice(2);
const config = { version, identifier, bundle: { iOS: { bundleVersion } } };
if (api) {
	const fail = () => { console.error("--dev-api 需要局域网 HTTP 或 HTTPS 源地址"); process.exit(2); };
	if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(api) || !URL.canParse(api)) fail();
	const { hostname, origin, protocol } = new URL(api);
	const local = hostname === "localhost" || hostname.endsWith(".local") || hostname === "127.0.0.1" ||
		/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hostname) && require("node:net").isIPv4(hostname);
	if (protocol === "http:" && !local) fail();
	const csp = require(file).app.security.csp
		.replace(/connect-src [^;]+/, "connect-src 'self' ipc: http://ipc.localhost " + origin + " " + origin.replace(/^http/, "ws"))
		.replace(/(img-src|media-src) [^;]+/g, directive => directive + " " + origin);
	config.app = { security: { csp, devCsp: csp } };
}
console.log(JSON.stringify(config));
JS
}

cmd_build() {
	local version="${version_override:-$(read_config_version)}"
	local build_number="${version##*.}"
	[ -n "$build_number" ] || die "版本号无法取出构建号：$version"
	command -v node >/dev/null || die "缺少 node"
	local cfg_json
	cfg_json="$(build_config "$version" "$build_number")"
	[ -d "$DESKTOP/node_modules" ] || (cd "$DESKTOP" && npm install)
	if [ -n "$dev_api_url" ]; then
		(cd "$ROOT" && VITE_API_BASE="${dev_api_url}" VITE_YONDER_DEV_AUTOLOGIN=1 VITE_YONDER_GLASS_VARIANT="${glass_variant}" npm run build)
	else
		(cd "$ROOT" && VITE_YONDER_GLASS_VARIANT="${glass_variant}" npm run build)
	fi

	echo "==> 准备 iOS 工程（${version} / ${build_number} / ${LAUNCH_BUNDLE}）"
	(cd "$DESKTOP" && npx --no-install tauri ios init --ci)
	(cd "$DESKTOP" && MARKETING_VERSION="$version" BUILD_NUMBER="$build_number" IOS_SIGNING_STYLE=development IOS_BUNDLE_ID="${bundle_id_override}" IOS_APP_NAME="${app_name_override}" node prepare-ios.mjs)

	# Homebrew 的 cargo 没有 iOS std；只在这次命令里借用 rustup 的工具链。
	local toolchain_bin="$HOME/.rustup/toolchains/${RUST_TOOLCHAIN}-aarch64-apple-darwin/bin"
	[ -x "$toolchain_bin/cargo" ] || die "找不到 rustup 的 $RUST_TOOLCHAIN 工具链；设置 YONDER_RUST_TOOLCHAIN 指向已安装的版本"
	export PATH="$toolchain_bin:$PATH"
	rustup target list --installed 2>/dev/null | grep -qx aarch64-apple-ios ||
		rustup target add aarch64-apple-ios >/dev/null 2>&1 || true

	echo "==> 编译（${configuration}）"
	local args=(ios build --target aarch64 --config "$cfg_json")
	[ "$configuration" = debug ] && args+=(--debug)
	(cd "$DESKTOP" && npx --no-install tauri "${args[@]}" --export-method debugging)

	[ -f "$IPA" ] || die "构建结束但没找到 $IPA"
	local out="$BUILD_DIR/last.ipa"
	cp "$IPA" "$out"
	echo "==> 完成：$out"
	echo "    版本 ${version}（build ${build_number}）· $(stat -f '%z' "$out") bytes"
}

cmd_install() {
	local device
	device="$(pick_device)" || exit 1
	IFS=$'\t' read -r udid name _ _ <<<"$device"
	[ "$do_build" = 1 ] && cmd_build
	local ipa="$BUILD_DIR/last.ipa"
	[ -f "$ipa" ] || ipa="$IPA"
	[ -f "$ipa" ] || die "没有可安装的 ipa；先跑 build 或去掉 --no-build"
	echo "==> 安装到 $name ($udid)"
	xcrun devicectl device install app --device "$udid" "$ipa"
	local installed
	installed="$(installed_version "$udid" || true)"
	echo "==> 手机上现在是 ${installed:-（未读到）}"
	if [ "$do_launch" = 1 ]; then
		echo "==> 启动"
		xcrun devicectl device process launch --device "$udid" "$LAUNCH_BUNDLE" ||
			echo "启动失败：手机锁屏时 SpringBoard 会拒绝，先解锁再重试（不影响安装）"
	fi
}

case "$action" in
config) version="${version_override:-$(read_config_version)}"; build_config "$version" "${version##*.}" ;;
query) cmd_query ;;
build) cmd_build ;;
install) cmd_install ;;
*) die "未知动作：$action（可用：query / config / build / install）" ;;
esac
