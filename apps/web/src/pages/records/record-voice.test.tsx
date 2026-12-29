// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RecordComposer } from "./record-composer.tsx";

const calls = vi.hoisted(() => ({
	upload: vi.fn(),
	create: vi.fn(),
	close: vi.fn(),
	saved: vi.fn(),
	prepare: vi.fn(),
	transcribe: vi.fn(),
}));
vi.mock("../../lib/ios-chat-microphone.ts", () => ({ prepareIosChatMicrophone: calls.prepare }));
vi.mock("../../lib/voice-transcript.ts", () => ({ startVoiceTranscript: calls.transcribe }));
vi.mock("@yonder/ui-data", () => ({
	useApi: () => ({ uploadAttachment: calls.upload }),
	usePerson: () => undefined,
	chatCacheGeneration: () => 1,
}));
vi.mock("./records-api.ts", () => ({ useRecordActions: () => ({ create: { mutateAsync: calls.create } }) }));
vi.mock("./record-place-picker.tsx", () => ({ RecordPlacePicker: () => null }));
const i18n = createI18n("zh-CN");

const stop = vi.fn();
const close = vi.fn();
const revoke = vi.fn();
const microphone = vi.fn();
const input = { getTracks: () => [{ stop }], getAudioTracks: () => [] };
class CaptureNode {
	static latest: CaptureNode | undefined;
	constructor() {
		CaptureNode.latest = this;
	}
	port = {
		onmessage: undefined as undefined | ((event: { data: ArrayBuffer | "flushed" }) => void),
		postMessage: () => this.port.onmessage?.({ data: "flushed" }),
	};
	connect = vi.fn();
	disconnect = vi.fn();
}

beforeEach(() => {
	let index = 0;
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL = () => `blob:record-${index++}`;
			static revokeObjectURL = revoke;
		},
	);
	vi.stubGlobal("AudioWorkletNode", CaptureNode);
	vi.stubGlobal(
		"AudioContext",
		class {
			audioWorklet = { addModule: async () => {} };
			resume = async () => {};
			close = close;
			createMediaStreamSource() {
				return { connect: (node: CaptureNode) => node };
			}
		},
	);
	close.mockResolvedValue(undefined);
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: microphone } });
	microphone.mockResolvedValue(input);
	calls.upload.mockResolvedValue({ id: "saved-audio" });
});
afterEach(async () => {
	cleanup();
	await waitFor(() => expect(history.state?.attachmentPreview).toBeUndefined());
	Reflect.deleteProperty(navigator, "mediaDevices");
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});
function mount() {
	return render(
		<I18nextProvider i18n={i18n}>
			<RecordComposer startWithPlace={false} onClose={calls.close} onSaved={calls.saved} />
		</I18nextProvider>,
	);
}
function more() {
	fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
}
async function start(label = "语音") {
	if (label === "重录") more();
	CaptureNode.latest = undefined;
	fireEvent.click(label === "重录" ? await screen.findByText(label) : screen.getByRole("button", { name: label }));
	await waitFor(() => expect(CaptureNode.latest?.port.onmessage).toBeTypeOf("function"));
	act(() => CaptureNode.latest?.port.onmessage?.({ data: new ArrayBuffer(16_000) }));
	return screen.findByRole("button", { name: "停止录音" });
}

test("short voice stays local until Save and uses the ordinary attachment endpoint, not a meeting or transcription", async () => {
	mount();
	expect(microphone).not.toHaveBeenCalled();
	const body = screen.getByPlaceholderText("想记点什么？");
	fireEvent.change(body, { target: { value: "Meeting the train" } });
	const button = await start();
	expect(calls.prepare).toHaveBeenCalledOnce();
	const save = screen.getByRole("button", { name: "保存" });
	expect(save).toBeDisabled();
	fireEvent.click(button);
	const preview = await screen.findByLabelText("试听语音");
	const player = preview.parentElement?.querySelector("audio") as HTMLAudioElement;
	expect(player).not.toHaveAttribute("controls");
	Object.defineProperty(player, "duration", { value: 18 });
	fireEvent.durationChange(player);
	expect(screen.getByText("录音")).toBeInTheDocument();
	expect(screen.getByText("0:18")).toBeInTheDocument();
	fireEvent.play(player);
	expect(screen.getByRole("button", { name: "暂停播放" })).toBeEnabled();
	fireEvent.ended(player);
	expect(body).toHaveValue("Meeting the train");
	expect(stop).toHaveBeenCalledOnce();
	expect(close).toHaveBeenCalledOnce();
	expect(calls.transcribe).not.toHaveBeenCalled();
	expect(calls.upload).not.toHaveBeenCalled();
	expect(calls.create).not.toHaveBeenCalled();
	fireEvent.click(save);
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	expect(calls.upload.mock.calls[0]?.[0]).toMatchObject({ name: "voice.wav", type: "audio/wav", size: 16044 });
	expect(calls.create).toHaveBeenCalledWith(
		expect.objectContaining({ attachmentIds: ["saved-audio"], text: "Meeting the train" }),
	);
});

test("retake can be cancelled without losing the draft, replacing or removing a clip revokes its URL", async () => {
	mount();
	fireEvent.click(await start());
	const audio = await screen.findByLabelText("试听语音");
	const original = audio.parentElement?.querySelector("audio")?.getAttribute("src");
	await start("重录");
	fireEvent.click(screen.getByRole("button", { name: "取消语音输入" }));
	expect(screen.getByLabelText("试听语音")).toBe(audio);
	fireEvent.click(await start("重录"));
	await waitFor(() => expect(revoke).toHaveBeenCalledWith(original));
	expect(screen.getAllByLabelText("试听语音")).toHaveLength(1);
	const replacement = screen.getByLabelText("试听语音").parentElement?.querySelector("audio")?.getAttribute("src");
	more();
	fireEvent.click(await screen.findByText("删除语音"));
	expect(revoke).toHaveBeenCalledWith(replacement);
	expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
	expect(calls.upload).not.toHaveBeenCalled();
});

test("permission denial releases audio resources and leaves the note editable", async () => {
	microphone.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
	mount();
	fireEvent.click(screen.getByRole("button", { name: "语音" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("麦克风权限被拒绝");
	expect(close).toHaveBeenCalledOnce();
	expect(screen.getByRole("button", { name: "语音" })).toBeEnabled();
	expect(screen.getByPlaceholderText("想记点什么？")).toBeEnabled();
	expect(calls.upload).not.toHaveBeenCalled();
});

test("an outstanding permission grant after leaving the composer cannot restart recording", async () => {
	let grant = () => {};
	const permission = new Promise<typeof input>((resolve) => {
		grant = () => resolve(input);
	});
	microphone.mockReturnValueOnce(permission);
	const view = mount();
	fireEvent.click(screen.getByRole("button", { name: "语音" }));
	await waitFor(() => expect(microphone).toHaveBeenCalledOnce());
	view.unmount();
	grant();
	await waitFor(() => expect(stop).toHaveBeenCalledOnce());
	expect(close).toHaveBeenCalledOnce();
	expect(calls.upload).not.toHaveBeenCalled();
});

test("Back during recording stops capture and Cancel keeps a playable draft", async () => {
	mount();
	await start();
	history.back();
	fireEvent.click(await screen.findByRole("button", { name: "取消" }));
	expect(await screen.findByLabelText("试听语音")).toBeInTheDocument();
	expect(stop).toHaveBeenCalledOnce();
	expect(calls.upload).not.toHaveBeenCalled();
	expect(calls.close).not.toHaveBeenCalled();
});
