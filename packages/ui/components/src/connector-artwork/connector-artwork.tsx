import type { ConnectorId } from "@yonder/protocol";
import { BrandIcon } from "../brand-icon/brand-icon.tsx";
import alarms from "./assets/alarms.svg";
import browser from "./assets/browser.svg";
import calendar from "./assets/calendar.svg";
import computer from "./assets/computer.svg";
import contacts from "./assets/contacts.svg";
import custom from "./assets/custom.svg";
import files from "./assets/files.svg";
import folder from "./assets/folder.svg";
import location from "./assets/location.svg";
import mail from "./assets/mail.svg";
import music from "./assets/music.svg";
import notes from "./assets/notes.svg";
import notifications from "./assets/notifications.svg";
import photos from "./assets/photos.svg";
import reminders from "./assets/reminders.svg";
import sms from "./assets/sms.svg";
import terminal from "./assets/terminal.svg";
import usage from "./assets/usage.svg";
import voice from "./assets/voice.svg";

const artwork = {
	computer,
	imap: mail,
	"local-files": folder,
	"computer-control": files,
	"computer-control:terminal": terminal,
	"computer-control:desktop": computer,
	"computer-control:browser": browser,
	"apple-alarms": alarms,
	"apple-contacts": contacts,
	"apple-reminders": reminders,
	"apple-calendar": calendar,
	"apple-photos": photos,
	"apple-notes": notes,
	"apple-mail": mail,
	"apple-music": music,
	"apple-voice-memos": voice,
	"android-clock": alarms,
	"android-usage": usage,
	"android-calendar": calendar,
	"android-contacts": contacts,
	"apple-files": folder,
	"android-files": folder,
	"android-location": location,
	"android-notifications": notifications,
	"android-photos": photos,
	"android-sms": sms,
} satisfies Record<
	| "computer"
	| "imap"
	| "computer-control:terminal"
	| "computer-control:desktop"
	| "computer-control:browser"
	| Exclude<ConnectorId, "apple-location" | `custom:${string}` | `${string}-write`>,
	string
>;

export function ConnectorArtwork({ id, brand, size = 40 }: { id: string; brand?: string | undefined; size?: number }) {
	const key = id.replace(/-write$/, "");
	const src = Object.hasOwn(artwork, key) ? artwork[key as keyof typeof artwork] : custom;
	const icon = <img aria-hidden alt="" draggable={false} className="shrink-0" src={src} width={size} height={size} />;
	const name = brand || key.replace(/^(custom|external):/, "");
	return src === custom && name ? <BrandIcon name={name} size={size} fallback={icon} /> : icon;
}
