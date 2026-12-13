import { IconButton } from "@yonder/ui-components";
import { PanelLeft } from "lucide-react";
import { AnimatePresence, motion, useMotionValue } from "motion/react";
import type { ReactNode } from "react";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import { TOP_BAR_ICON } from "./top-bar.tsx";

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
			<PanelLeft {...TOP_BAR_ICON} aria-hidden="true" />
		</IconButton>
	);
}

/** A fixed full-screen material fades with the menu's horizontal travel. */
export function PhoneSidebar({ open, onOpenChange, label, content }: PhoneSidebarProps) {
	const progress = useMotionValue(0);
	const close = () => onOpenChange(false);
	return (
		<AnimatePresence>
			{open ? (
				<div key="phone-sidebar" data-phone-sidebar className="absolute inset-0 z-[var(--z-overlay)] overflow-hidden">
					<motion.span
						aria-hidden
						className="material material-thick pointer-events-none absolute inset-0 shadow-none!"
						style={{ opacity: progress }}
					/>
					<GesturePanel
						open
						modal
						side="left"
						swipeAnywhere
						progress={progress}
						recedeBackground={false}
						layerKey="phone-sidebar"
						label={label}
						priority={20}
						onBack={close}
						className="bg-transparent! pt-[var(--safe-area-top,env(safe-area-inset-top))] ps-[var(--safe-area-left,env(safe-area-inset-left))] pe-[var(--safe-area-right,env(safe-area-inset-right))]"
					>
						{content}
					</GesturePanel>
				</div>
			) : null}
		</AnimatePresence>
	);
}

/** The account at the sidebar's foot: a full-width row above the home indicator that opens the settings. */
export function PhoneSidebarFooter({ avatar, name, onOpen }: { avatar: ReactNode; name: string; onOpen: () => void }) {
	return (
		<button
			type="button"
			onClick={onOpen}
			className="flex shrink-0 cursor-pointer items-center gap-[var(--spacing-3)] px-[var(--spacing-6)] py-[var(--spacing-3)] pb-[calc(var(--spacing-3)+var(--safe-area-bottom,env(safe-area-inset-bottom)))] text-start text-body hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
		>
			{avatar}
			<span className="min-w-0 flex-1 truncate font-medium text-[var(--color-text-primary)]">{name}</span>
		</button>
	);
}
