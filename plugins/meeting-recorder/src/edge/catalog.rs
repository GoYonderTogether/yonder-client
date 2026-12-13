// Public model assets only. Changing a model creates a separate on-disk version.
// Paths, digests and byte limits are part of the signed application, never supplied by a webview.
pub struct Model {
    pub name: &'static str,
    pub bytes: u64,
    pub digest: &'static str,
    pub files: &'static [(&'static str, u64, &'static str)],
}
pub const MIRRORS: &[&str] = &[
    "https://dl.zethai.cn/models/asr/",
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/",
];

pub const STREAM: Model = Model {
    name: "sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05",
    bytes: 133895136,
    digest: "fa5f63d618e5a01526e275a358bb7772e403f84808a4769fba52cffd8160bf74",
    files: &[
        (
            "decoder.onnx",
            11309084,
            "a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257",
        ),
        (
            "tokens.txt",
            58806,
            "b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c",
        ),
        (
            "joiner.int8.onnx",
            2581422,
            "aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3",
        ),
        (
            "encoder.int8.onnx",
            155278641,
            "908596dcc137a73b95be908ca55e88caa1b3dbbe8027c171615f4b0609c5eb1e",
        ),
    ],
};

pub const BATCH: Model = Model {
    name: "sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25",
    bytes: 878702423,
    digest: "393f8a14e2f5fb96746aaab342997a40641001fbd5bf9592a080a8329178ee96",
    files: &[
        (
            "conv_frontend.onnx",
            44148281,
            "d22dc4423e0940e49884e903d2ea2f7e5567c14fc1aed97e4e26d6b8f208ef9e",
        ),
        (
            "decoder.int8.onnx",
            755914231,
            "4f6885be5959ae26af3089d38ee7972c5fafbeeb1cf8d5e76eab6d8b61ca5771",
        ),
        (
            "encoder.int8.onnx",
            182491662,
            "60748d3e6744a57c9c91e1b17424a6c2990567e8adceb0783940c03ed98fa9d9",
        ),
        (
            "tokenizer/merges.txt",
            1671853,
            "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5",
        ),
        (
            "tokenizer/vocab.json",
            2776833,
            "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
        ),
        (
            "tokenizer/tokenizer_config.json",
            12487,
            "4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c",
        ),
    ],
};
