// The pinned C header owns the ABI layout. No C++ object, borrowed string or
// exception crosses the Rust boundary. Weights have already been verified.
#include "c-api.h"
#include <cstring>
#include <memory>
#include <new>

namespace {
template <typename T, void (*Destroy)(const T *)> struct Release {
    void operator()(const T *p) const { Destroy(p); }
};
template <typename T, void (*Destroy)(const T *)>
using Owned = std::unique_ptr<const T, Release<T, Destroy>>;

struct Live {
    Owned<SherpaOnnxOnlineRecognizer, SherpaOnnxDestroyOnlineRecognizer> recognizer;
    Owned<SherpaOnnxOnlineStream, SherpaOnnxDestroyOnlineStream> stream;
};

bool copy_text(char *out, size_t capacity, const char *text) {
    if (!text) return false;
    const auto len = std::strlen(text);
    if (len >= capacity) return false;
    std::memcpy(out, text, len + 1);
    return true;
}

void decode(const Live &live) {
    while (SherpaOnnxIsOnlineStreamReady(live.recognizer.get(), live.stream.get())) {
        SherpaOnnxDecodeOnlineStream(live.recognizer.get(), live.stream.get());
    }
}
} // namespace

extern "C" Live *yonder_asr_open(const char *const *paths) noexcept {
    try {
        SherpaOnnxOnlineRecognizerConfig config{};
        config.feat_config.sample_rate = 16000;
        config.feat_config.feature_dim = 80;
        config.model_config.transducer.encoder = paths[0];
        config.model_config.transducer.decoder = paths[1];
        config.model_config.transducer.joiner = paths[2];
        config.model_config.tokens = paths[3];
        config.model_config.num_threads = 1;
        config.model_config.provider = "cpu";
        config.decoding_method = "greedy_search";
        config.enable_endpoint = 1;
        config.rule1_min_trailing_silence = 2.4f;
        config.rule2_min_trailing_silence = 0.9f;
        config.rule3_min_utterance_length = 12.0f;
        std::unique_ptr<Live> live(new Live);
        live->recognizer.reset(SherpaOnnxCreateOnlineRecognizer(&config));
        if (!live->recognizer) return nullptr;
        live->stream.reset(SherpaOnnxCreateOnlineStream(live->recognizer.get()));
        return live->stream ? live.release() : nullptr;
    } catch (...) {
        return nullptr;
    }
}

extern "C" void yonder_asr_close(Live *live) noexcept { delete live; }

// 0 = tentative text, 1 = committed utterance, -1 = unusable session.
extern "C" int yonder_asr_step(Live *live, const float *audio, int count,
                                int finish, char *out, size_t capacity) noexcept {
    try {
        const auto *stream = live->stream.get();
        const auto *r = live->recognizer.get();
        if (count > 0) {
            SherpaOnnxOnlineStreamAcceptWaveform(stream, 16000, audio, count);
            decode(*live);
        }
        const bool commit = finish || SherpaOnnxOnlineStreamIsEndpoint(r, stream);
        if (commit) {
            // Pad the model's look-ahead only. This is never added to media time.
            static const float silence[12800]{};
            SherpaOnnxOnlineStreamAcceptWaveform(stream, 16000, silence, 12800);
            SherpaOnnxOnlineStreamInputFinished(stream);
            decode(*live);
        }
        Owned<SherpaOnnxOnlineRecognizerResult, SherpaOnnxDestroyOnlineRecognizerResult>
            result(SherpaOnnxGetOnlineStreamResult(r, stream));
        if (!result || !copy_text(out, capacity, result->text)) return -1;
        if (!commit) return 0;
        live->stream.reset(SherpaOnnxCreateOnlineStream(r));
        return live->stream ? 1 : -1;
    } catch (...) {
        return -1;
    }
}

#ifdef EDGE_DESKTOP
extern "C" int yonder_asr_batch(const char *const *paths, const float *audio, int count,
                                 char *out, size_t capacity) noexcept {
    try {
        SherpaOnnxOfflineRecognizerConfig config{};
        config.feat_config.sample_rate = 16000;
        config.feat_config.feature_dim = 128;
        config.decoding_method = "greedy_search";
        config.model_config.provider = "cpu";
        config.model_config.num_threads = 2;
        auto &q = config.model_config.qwen3_asr;
        q.conv_frontend = paths[0];
        q.encoder = paths[1];
        q.decoder = paths[2];
        q.tokenizer = paths[3];
        q.max_total_len = 1024;
        q.max_new_tokens = 448;
        q.temperature = 1e-6f;
        q.top_p = 0.8f;
        q.seed = 42;
        Owned<SherpaOnnxOfflineRecognizer, SherpaOnnxDestroyOfflineRecognizer>
            r(SherpaOnnxCreateOfflineRecognizer(&config));
        if (!r) return -1;
        Owned<SherpaOnnxOfflineStream, SherpaOnnxDestroyOfflineStream> s(SherpaOnnxCreateOfflineStream(r.get()));
        if (!s) return -1;
        SherpaOnnxOfflineStreamSetOption(s.get(), "language", "Chinese");
        const char *language = SherpaOnnxOfflineStreamGetOption(s.get(), "language");
        if (!language || std::strcmp(language, "Chinese")) return -1;
        SherpaOnnxAcceptWaveformOffline(s.get(), 16000, audio, count);
        SherpaOnnxDecodeOfflineStream(r.get(), s.get());
        Owned<SherpaOnnxOfflineRecognizerResult, SherpaOnnxDestroyOfflineRecognizerResult>
            result(SherpaOnnxGetOfflineStreamResult(s.get()));
        return result && copy_text(out, capacity, result->text) ? 0 : -1;
    } catch (...) {
        return -1;
    }
}
#endif
