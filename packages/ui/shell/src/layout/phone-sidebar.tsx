import { IconButton } from "@yonder/ui-components";
import { PanelLeft } from "lucide-react";
import { AnimatePresence } from "motion/react";
import type { ReactNode } from "react";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import { OverlayBackdrop } from "../overlay/overlay-backdrop.tsx";

export interface PhoneSidebarProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	label: string;
	/** The frame fills the sidebar: own Bots, recent tasks and the account footer. */
	content: ReactNode;
}

/** The button every phone tab root shows at its top left. */
export function PhoneSidebarButton({
	label,
	expanded,
	onOpen,
}: {
	label: string;
	expanded: boolean;
	onOpen: () => void;
}) {
	return (
		<IconButton aria-label={label} aria-expanded={expanded} aria-haspopup="dialog" size="sm" onClick={onOpen}>
			<PanelLeft size={22} strokeWidth={1.8} aria-hidden="true" />
		</IconButton>
	);
}

/** The phone's left sidebar: a modal panel over the tab root, closed by its scrim, a drag or Back. */
export function PhoneSidebar({ open, onOpenChange, label, content }: PhoneSidebarProps) {
	const close = () => onOpenChange(false);
	return (
		<AnimatePresence>
			{open ? (
				<div key="phone-sidebar" data-phone-sidebar className="absolute inset-0 z-40">
					<OverlayBackdrop onClose={close} />
					<GesturePanel
						open
						modal
						side="left"
						layerKey="phone-sidebar"
						label={label}
						priority={20}
						onBack={close}
						className="absolute inset-y-0 start-0 flex w-[85%] max-w-[22rem] flex-col bg-[var(--color-bg-base)] pt-[var(--safe-area-top,env(safe-area-inset-top))]"
					>
						{content}
					</GesturePanel>
				</div>
			) : null}
		</AnimatePresence>
	);
}
