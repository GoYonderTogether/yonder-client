import { Button } from "@yonder/ui-components";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { activeSession } from "./session.ts";

interface Props {
	stage: "phone" | "code";
	target: string;
	disabled: boolean;
	onPhone: (number: string) => void;
	onCode: (code: string) => void;
	onError: (message: string) => void;
}

export default function InternalFill({ stage, target, disabled, onPhone, onCode, onError }: Props) {
	const { i18n } = useTranslation();
	const zh = i18n.language.startsWith("zh");
	const [busy, setBusy] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	async function fill() {
		setBusy(true);
		try {
			const state = await activeSession.refresh?.();
			if (!button.current || !state) return;
			if (!state.target) onError(zh ? "请在内测浮窗中重置账号。" : "Reset the account in the test panel.");
			else if (stage === "phone") onPhone(state.target.slice(2));
			else if (state.target === target && state.code && /^\d{6}$/.test(state.code)) onCode(state.code);
			else onError(zh ? "请用测试手机号重新获取验证码。" : "Request a new code for the test number.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<Button ref={button} type="button" variant="link" size="sm" disabled={disabled || busy} onClick={() => void fill()}>
			{stage === "phone" ? (zh ? "填入测试手机号" : "Fill test number") : zh ? "填入验证码" : "Fill code"}
		</Button>
	);
}
