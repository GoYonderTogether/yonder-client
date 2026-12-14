use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const STATIC_LIBS: &[&str] = &[
    "sherpa-onnx-c-api",
    "sherpa-onnx-core",
    "kaldi-hmm-gmm-core",
    "kaldi-native-io-core",
    "kaldi-decoder-core",
    "sherpa-onnx-kaldifst-core",
    "sherpa-onnx-fstfar",
    "sherpa-onnx-fstlookahead",
    "sherpa-onnx-fstngram",
    "sherpa-onnx-fst",
    "kaldi-native-fbank-core",
    "kissfft-float",
    "onnxruntime",
    "ssentencepiece_core",
    "utf8proc",
];

pub fn link() {
    println!("cargo:rustc-check-cfg=cfg(edge_speech)");
    println!("cargo:rerun-if-changed=engine/stage.mjs");
    println!("cargo:rerun-if-changed=engine/recognizer.cpp");
    println!("cargo:rerun-if-env-changed=YONDER_EDGE_ENGINE");
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    let cpu = env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    let arch = match (os.as_str(), cpu.as_str()) {
        ("ios", "aarch64") if env::var("TARGET").unwrap() == "aarch64-apple-ios" => "device",
        ("ios", "aarch64" | "x86_64") => cpu.as_str(),
        ("macos", "aarch64") => "osx-arm64",
        ("macos", "x86_64") => "osx-x64",
        ("android", "aarch64") => "arm64-v8a",
        ("android", "x86_64") => "x86_64",
        ("android", "x86") => "x86",
        ("android", "arm") => "armeabi-v7a",
        ("windows", "aarch64" | "x86_64")
            if env::var("CARGO_CFG_TARGET_ENV").unwrap() == "msvc" =>
        {
            let static_crt = env::var("CARGO_CFG_TARGET_FEATURE")
                .unwrap_or_default()
                .split(',')
                .any(|v| v == "crt-static");
            match (cpu.as_str(), static_crt) {
                ("aarch64", true) => "win-arm64-mt",
                ("aarch64", false) => "win-arm64-md",
                (_, true) => "win-x64-mt",
                (_, false) => "win-x64-md",
            }
        }
        _ => return,
    };
    if env::var("PROFILE").as_deref() == Ok("debug")
        && env::var("YONDER_EDGE_ENGINE").as_deref() == Ok("0")
    {
        return;
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("engine");
    let staged = Command::new("node")
        .args(["engine/stage.mjs", &os, arch])
        .arg(&out)
        .stderr(Stdio::inherit())
        .output()
        .expect("node required to stage speech runtime");
    assert!(
        staged.status.success(),
        "Cannot stage verified speech runtime"
    );
    let mut cc = cc::Build::new();
    cc.cpp(true)
        .include(&out)
        .file("engine/recognizer.cpp")
        .flag_if_supported("-std=c++17")
        .flag_if_supported("/EHsc");
    if os == "android" {
        cc.cpp_link_stdlib("c++_static");
    }
    if os == "macos" || os == "windows" {
        cc.define("EDGE_DESKTOP", None);
    }
    cc.compile("edge_recognizer");
    let search = |dir: &Path| println!("cargo:rustc-link-search=native={}", dir.display());
    match os.as_str() {
        "android" => {
            // The NDK's libc++.a linker script loads both c++_static and c++abi.
            // cc names the first archive directly, so include the exception and allocation runtime too.
            println!("cargo:rustc-link-lib=c++abi");
            search(&out.join(arch));
            println!("cargo:rustc-link-lib=dylib=sherpa-onnx-c-api");
            println!("cargo:rustc-link-lib=dylib=onnxruntime");
        }
        "ios" => {
            search(&out);
            println!("cargo:rustc-link-lib=static=sherpa-onnx");
            println!("cargo:rustc-link-lib=static=onnxruntime");
        }
        _ => {
            let dir = String::from_utf8(staged.stdout).expect("speech library path");
            search(Path::new(&dir));
            for lib in STATIC_LIBS {
                println!("cargo:rustc-link-lib=static={lib}");
            }
        }
    }
    if os == "macos" || os == "ios" {
        for framework in ["CoreML", "Foundation", "Accelerate"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    println!("cargo:rustc-cfg=edge_speech");
}
