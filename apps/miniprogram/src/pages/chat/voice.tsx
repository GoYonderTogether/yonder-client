import { Button as NativeButton, View } from "@tarojs/components";
import Taro, { useDidHide } from "@tarojs/taro";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { t } from "../../lib/i18n";
import { openVoiceTranscript } from "../../lib/voice-transcript";

const FRAME_KB = 3;

type Recorder = ReturnType<typeof Taro.getRecorderManager>;
type RecorderEvents = {
	start: Parameters<Recorder["onStart"]>[0];
	stop: Parameters<Recorder["onStop"]>[0];
	frame: Parameters<Recorder["onFrameRecorded"]>[0];
	error: Parameters<Recorder["onError"]>[0];
};

let nativeRecorder: Recorder | undefined;
let nativeOwner: { capture: Capture; events: RecorderEvents; active(): boolean } | undefined;

function recorderManager() {
	if (nativeRecorder) return nativeRecorder;
	const manager = Taro.getRecorderManager();
	manager.onStart((event) => {
		if (nativeOwner?.active()) nativeOwner.events.start(event);
	});
	manager.onFrameRecorded((frame) => {
		if (nativeOwner?.active()) nativeOwner.events.frame(frame);
	});
	manager.onStop((result) => {
		const owner = nativeOwner;
		nativeOwner = undefined;
		if (owner?.active()) owner.events.stop(result);
	});
	manager.onError((error) => {
		const owner = nativeOwner;
		nativeOwner = undefined;
		if (owner?.active()) owner.events.error(error);
	});
	nativeRecorder = manager;
	return manager;
}

type Capture = {
	stream?: ReturnType<typeof openVoiceTranscript>;
	capturing: boolean;
	stopping?: boolean;
	sentBytes: number;
	receivedLastFrame?: boolean;
};

export function VoiceInput({
	onText,
	onPreview,
	onError,
	compact = false,
}: {
	onText: (text: string) => void;
	onPreview?: (text: string) => void;
	onError: (text: string) => void;
	compact?: boolean;
}) {
	const [state, setState] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
	const events = useRef<RecorderEvents>();
	const callbacks = useRef({ onText, onPreview, onError });
	callbacks.current = { onText, onPreview, onError };
	const current = useRef<Capture>();
	const cancel = useCallback(() => {
		const capture = current.current;
		current.current = undefined;
		capture?.stream?.cancel();
		if (capture?.capturing && !capture.stopping && nativeOwner?.capture === capture) nativeRecorder?.stop();
	}, []);
	const clear = useCallback(() => {
		cancel();
		callbacks.current.onPreview?.("");
		setState("idle");
	}, [cancel]);
	const failed = useCallback(() => {
		clear();
		callbacks.current.onError(t("实时转写暂不可用", "Live transcription is unavailable"));
	}, [clear]);
	useDidHide(clear);
	useEffect(() => {
		if (process.env.TARO_ENV === "h5") return;
		events.current = {
			start() {
				if (current.current?.capturing) setState("recording");
			},
			frame({ frameBuffer, isLastFrame }) {
				const capture = current.current;
				if (!capture?.capturing) return;
				capture.sentBytes += frameBuffer.byteLength;
				capture.receivedLastFrame ||= isLastFrame;
				capture.stream?.frame(frameBuffer);
			},
			stop({ fileSize, tempFilePath }) {
				const capture = current.current;
				if (!capture?.capturing) return;
				capture.capturing = false;
				setState("transcribing");
				const length = fileSize - capture.sentBytes;
				if (capture.receivedLastFrame || length === 0) {
					capture.stream?.finish();
					return;
				}
				if (!Number.isSafeInteger(length) || length < 0 || length > FRAME_KB * 1024 || length % 2) return failed();
				// WeChat can report stop before its last partial frame. Flush only that tail into this socket.
				Taro.getFileSystemManager().readFile({
					filePath: tempFilePath,
					position: capture.sentBytes,
					length,
					success: ({ data }) => {
						if (current.current !== capture) return;
						if (typeof data === "string" || data.byteLength !== length) return failed();
						capture.stream?.frame(data);
						capture.stream?.finish();
					},
					fail: () => {
						if (current.current === capture) failed();
					},
				});
			},
			error(error) {
				if (current.current) {
					current.current.capturing = false;
					clear();
					callbacks.current.onError(error.errMsg);
				}
			},
		};
		return () => {
			cancel();
			callbacks.current.onPreview?.("");
			events.current = undefined;
		};
	}, [cancel, clear, failed]);
	const toggle = async () => {
		if (state === "transcribing") return;
		if (current.current) {
			if (current.current.capturing) {
				if (current.current.stopping) return;
				current.current.stopping = true;
				setState("transcribing");
				nativeRecorder?.stop();
			} else clear();
			return;
		}
		const binding = events.current;
		if (!binding) return;
		const capture: Capture = { capturing: false, sentBytes: 0 };
		current.current = capture;
		setState("starting");
		try {
			await Taro.authorize({ scope: "scope.record" });
		} catch {
			if (current.current !== capture) return;
			clear();
			callbacks.current.onError(
				t("请在小程序设置中允许使用麦克风", "Allow microphone access in mini program settings"),
			);
			void Taro.openSetting();
			return;
		}
		if (current.current !== capture) return;
		capture.stream = openVoiceTranscript({
			ready: () => {
				if (current.current !== capture) return;
				if (nativeOwner) return failed();
				const manager = recorderManager();
				nativeOwner = { capture, events: binding, active: () => current.current === capture };
				capture.capturing = true;
				try {
					manager.start({
						duration: 600_000,
						format: "PCM",
						frameSize: FRAME_KB,
						sampleRate: 16000,
						numberOfChannels: 1,
					});
				} catch {
					nativeOwner = undefined;
					capture.capturing = false;
					failed();
				}
			},
			preview: (text) => {
				if (current.current === capture) callbacks.current.onPreview?.(text);
			},
			done: (text) => {
				if (current.current !== capture) return;
				clear();
				if (text) callbacks.current.onText(text);
				else callbacks.current.onError(t("未识别到语音", "No speech recognized"));
			},
			failed: () => {
				if (current.current === capture) failed();
			},
		});
	};
	if (process.env.TARO_ENV === "h5") return null;
	if (compact)
		return (
			<NativeButton
				className="composer-tool mini-chat-icon-button mini-chat-voice"
				ariaLabel={
					state === "recording"
						? t("结束录音", "Finish recording")
						: state === "transcribing" || state === "starting"
							? t("正在转录", "Transcribing")
							: t("语音输入", "Voice input")
				}
				disabled={state === "transcribing" ? true : undefined}
				onClick={() => void toggle()}
			>
				{state === "transcribing" || state === "starting" ? (
					<View className="mini-chat-spinner" />
				) : state === "recording" ? (
					<View className="mini-chat-recording-icon" />
				) : (
					<View className="mini-chat-mic-icon" />
				)}
			</NativeButton>
		);
	return (
		<Button secondary loading={state === "transcribing"} onClick={() => void toggle()}>
			{state === "recording" ? t("结束录音", "Finish recording") : t("语音", "Voice")}
		</Button>
	);
}
