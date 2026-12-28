import { Plus } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./record-dock.css";

type OpenRecord = () => void;
type Register = (open: OpenRecord) => () => void;
const RegisterContext = createContext<Register | null>(null);
const ActionContext = createContext<OpenRecord | undefined>(undefined);

/** The page owns the editor. Register only while its root is visible in the shell. */
export function useRegisterRecordComposer(open: OpenRecord | undefined) {
	const register = useContext(RegisterContext);
	const latest = useRef(open);
	useLayoutEffect(() => {
		latest.current = open;
	}, [open]);
	const enabled = Boolean(open);
	useLayoutEffect(() => {
		if (enabled && register) return register(() => latest.current?.());
	}, [enabled, register]);
	return Boolean(register && enabled);
}

export function useRecordDockAction() {
	return useContext(ActionContext);
}

export function RecordDockProvider({
	enabled,
	covered = false,
	children,
}: {
	enabled: boolean;
	covered?: boolean;
	children: ReactNode;
}) {
	const [action, setAction] = useState<OpenRecord>();
	const register = useCallback<Register>((open) => {
		setAction(() => open);
		// Exiting pages can outlive the page replacing them during a transition.
		return () => setAction((current) => (current === open ? undefined : current));
	}, []);
	return (
		// Keep the page registration while a conversation covers the dock. It must
		// not sprout an extra header action behind the chat sheet.
		<RegisterContext value={enabled ? register : null}>
			<ActionContext value={enabled && !covered ? action : undefined}>{children}</ActionContext>
		</RegisterContext>
	);
}

export function RecordDockButton({ open }: { open: OpenRecord }) {
	const { t } = useTranslation();
	return (
		<button type="button" className="composer-record-new" onClick={() => open()}>
			<Plus size={19} strokeWidth={2.2} aria-hidden />
			{t("records.add")}
		</button>
	);
}

// Textarea placeholders clip mid-glyph on WebKit. Let the name shrink inside
// the localized phrase while preserving the complete native placeholder.
export function RecordDockHint({ text, name }: { text: string; name: string }) {
	const parts = text.split(name);
	return (
		<span className="composer-record-hint composer-text-style" aria-hidden>
			{parts.length === 2 ? (
				<>
					{parts[0]}
					<bdi>{name}</bdi>
					{parts[1]}
				</>
			) : (
				text
			)}
		</span>
	);
}
