import { Plus } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./record-dock.css";

type OpenRecord = () => void;
type Register = (open: OpenRecord) => () => void;
const RegisterContext = createContext<Register | null>(null);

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

export function useRecordDock(enabled: boolean) {
	const [action, setAction] = useState<OpenRecord>();
	const register = useCallback<Register>((open) => {
		setAction(() => open);
		// Exiting pages can outlive the page replacing them during a transition.
		return () => setAction((current) => (current === open ? undefined : current));
	}, []);
	return {
		register: enabled ? register : null,
		action: enabled ? action : undefined,
	};
}

export function RecordDockProvider({
	register,
	enabled = false,
	children,
}: {
	register?: Register | null;
	enabled?: boolean;
	children: ReactNode;
}) {
	const fallback = useRecordDock(register === undefined && enabled);
	return <RegisterContext value={register === undefined ? fallback.register : register}>{children}</RegisterContext>;
}

export function RecordDockButton({ open }: { open: OpenRecord }) {
	const { t } = useTranslation();
	return (
		<div className="record-dock">
			<button type="button" className="composer-record-new" onClick={() => open()}>
				<Plus size={19} strokeWidth={2.2} aria-hidden />
				{t("records.add")}
			</button>
		</div>
	);
}
