import { useNavigate } from "react-router";
import { memoryFileRoute, memoryPersonRoute } from "./memory-view.ts";

export { memoryFileRoute, memoryPersonRoute };

/** Open in a single reader, regardless of where the reference was selected. */
export function useOpenMemoryFile(): (path: string, title?: string) => void {
	const navigate = useNavigate();
	return (path) => navigate(memoryFileRoute(path), { state: { fromFileLink: true } });
}

export function useOpenPerson(): (entityId: string) => void {
	const navigate = useNavigate();
	return (entityId) => navigate(memoryPersonRoute(entityId), { state: { fromFileLink: true } });
}
