import { useLocation, useNavigate } from "react-router";

// The folder browser shares the Records URL. A detail can remount the frame,
// so its Back action needs the opener even when the local route trail is gone.
export function useMemoryNavigation() {
	const { pathname, search } = useLocation();
	const navigate = useNavigate();
	const fromMemoryFolders = pathname === "/memory" && new URLSearchParams(search).get("view") === "folders";
	return (path: string) => navigate(path, fromMemoryFolders ? { state: { fromMemoryFolders } } : undefined);
}
