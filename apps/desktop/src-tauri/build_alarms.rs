use std::{env, path::PathBuf, process::Command};

pub fn build() {
    const SOURCES: [&str; 3] = [
        "../apple/AppleAlarms.swift",
        "../apple/AppleClock.swift",
        "../apple/AppleClockState.swift",
    ];
    for source in SOURCES {
        println!("cargo:rerun-if-changed={source}");
    }
    println!("cargo:rerun-if-changed=../apple/AlarmKitConfirm.mm");
    println!("cargo:rerun-if-changed=../apple/AppleWriteConfirm.h");
    println!("cargo:rerun-if-env-changed=IPHONEOS_DEPLOYMENT_TARGET");

    let target = env::var("TARGET").expect("Cargo target");
    let (arch, sdk, suffix) = match target.as_str() {
        "aarch64-apple-ios" => ("arm64", "iphoneos", ""),
        "aarch64-apple-ios-sim" => ("arm64", "iphonesimulator", "-simulator"),
        "x86_64-apple-ios" => ("x86_64", "iphonesimulator", "-simulator"),
        _ => panic!("unsupported iOS target: {target}"),
    };
    let deployment = env::var("IPHONEOS_DEPLOYMENT_TARGET").unwrap_or_else(|_| "14.0".into());
    let sdk_path = Command::new("xcrun")
        .args(["--sdk", sdk, "--show-sdk-path"])
        .output()
        .expect("locate iOS SDK");
    assert!(sdk_path.status.success(), "could not locate iOS SDK");
    let sdk_path = String::from_utf8(sdk_path.stdout).expect("UTF-8 SDK path");
    let sdk_path = sdk_path.trim();

    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    let object = out.join("AppleAlarms.o");
    let library = out.join("libyonder_alarmkit.a");
    let compiled = Command::new("xcrun")
        .args([
            "--sdk",
            sdk,
            "swiftc",
            "-emit-object",
            "-parse-as-library",
            "-whole-module-optimization",
            "-module-name",
            "YonderAlarmKit",
            "-sdk",
            sdk_path,
            "-target",
        ])
        .arg(format!("{arch}-apple-ios{deployment}{suffix}"))
        .args(SOURCES)
        .arg("-o")
        .arg(&object)
        .status()
        .expect("compile AlarmKit Swift bridge");
    assert!(
        compiled.success(),
        "AlarmKit Swift bridge failed to compile"
    );

    let archived = Command::new("xcrun")
        .args(["--sdk", sdk, "libtool", "-static", "-o"])
        .arg(&library)
        .arg(&object)
        .status()
        .expect("archive AlarmKit bridge");
    assert!(archived.success(), "AlarmKit bridge archive failed");
    cc::Build::new()
        .cpp(true)
        .flag("-fobjc-arc")
        .file("../apple/AlarmKitConfirm.mm")
        .compile("yonder_alarmkit_confirm");

    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-search=native={sdk_path}/usr/lib/swift");
    println!("cargo:rustc-link-lib=static=yonder_alarmkit");
    println!("cargo:rustc-link-arg=-Wl,-weak_framework,AlarmKit");
}
