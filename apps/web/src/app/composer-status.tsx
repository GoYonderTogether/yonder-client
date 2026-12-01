import type { useCompactConversation } from "@yonder/ui-data";
import { CompactStatus } from "./completion/compact-status.tsx";

export function ComposerStatus({ compact }: { compact: ReturnType<typeof useCompactConversation> }) {
	return <CompactStatus command={compact} />;
}
