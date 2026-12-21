import { useNavigate } from "react-router";
import { memoryFileRoute } from "./memory-view.ts";

export { memoryFileRoute };

/** Open in a single reader, regardless of where the reference was selected. */
export function useOpenMemoryFile(): (path: string, title?: string) => void {
	const navigate = useNavigate();
	return (path) => navigate(memoryFileRoute(path), { state: { fromFileLink: true } });
}
