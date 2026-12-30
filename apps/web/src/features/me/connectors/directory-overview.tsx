import { BrandIcon, Button, ListGroup, ListRow } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronLeft, Plus } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import activity from "./category-activity.svg";
import files from "./category-files.svg";
import media from "./category-media.svg";
import services from "./category-services.svg";
import { DirectoryEntry } from "./directory-tile.tsx";

const categories = [
	{
		key: "communication",
		brand: "apple-mail",
		ids: ["gmail", "qq-mail", "imap", "apple-mail", "apple-contacts", "android-contacts", "android-sms"],
	},
	{
		key: "planning",
		brand: "apple-calendar",
		ids: [
			"apple-calendar",
			"android-calendar",
			"apple-reminders",
			"apple-notes",
			"external:notion",
			"apple-voice-memos",
			"apple-alarms",
			"android-clock",
		],
	},
	{
		key: "files",
		image: files,
		ids: ["local-files", "apple-files", "apple-photos", "android-files", "android-photos"],
	},
	{
		key: "services",
		image: services,
		ids: ["external:mcdonalds", "external:luckin", "external:amap", "android-location"],
	},
	{ key: "media", image: media, ids: ["custom:xiaohongshu", "custom:douyin", "external:hackernews", "apple-music"] },
	{ key: "activity", image: activity, ids: ["android-notifications", "android-usage"] },
] as const;

type Tile = ComponentProps<typeof DirectoryEntry>;
export function DirectoryOverview({
	items,
	browse,
	manage,
}: {
	items: Tile[];
	browse: (category: "recommended" | "custom") => void;
	manage: ReactNode;
}) {
	const { t } = useTranslation();
	const [selected, select] = useState<(typeof categories)[number]["key"] | "connected">();
	const connected = items.filter((item) => item.status.connected && !item.id.startsWith("computer-control:"));
	const byId = new Map(items.map((item) => [item.id, item]));
	const sections = categories
		.map((category) => ({ ...category, entries: category.ids.flatMap((id) => byId.get(id) ?? []) }))
		.filter((section) => section.entries.length);
	const current = sections.find((section) => section.key === selected);
	const list = (title: string, entries: Tile[]) =>
		entries.length > 0 && (
			<ListGroup title={title}>
				{entries.map((item) => (
					<DirectoryEntry key={item.id} {...item} />
				))}
			</ListGroup>
		);
	const label = t("connectors.mail.status.connected");
	if (selected === "connected" || current) {
		const entries = current?.entries ?? connected;
		return (
			<>
				<Button variant="link" className="self-start" onClick={() => select(undefined)}>
					<ChevronLeft size={ICON_SIZE.sm} />
					{t("app.back")}
				</Button>
				{current && <h3 className="font-medium">{t(`connectors.overview.${current.key}`)}</h3>}
				{list(
					label,
					entries.filter((item) => item.status.connected),
				)}
				{list(
					t("connectors.overview.available"),
					entries.filter((item) => !item.status.connected),
				)}
				{!entries.length && <p>{t("connectors.empty")}</p>}
			</>
		);
	}
	return (
		<>
			{list(label, connected.slice(0, 3))}
			{connected.length > 3 && (
				<Button variant="link" className="self-start" onClick={() => select("connected")}>
					{t("connectors.overview.all", { count: connected.length })}
				</Button>
			)}
			{sections.length > 0 && (
				<ListGroup title={t("connectors.overview.add")}>
					{sections.map((section) => (
						<ListRow
							key={section.key}
							className="py-[var(--spacing-2)]!"
							leading={
								<span className="flex size-9 items-center justify-center">
									{"brand" in section ? (
										<BrandIcon name={section.brand} size={36} />
									) : (
										<img src={section.image} alt="" width={30} height={30} />
									)}
								</span>
							}
							title={t(`connectors.overview.${section.key}`)}
							trailing={
								<span className="text-caption text-[var(--color-text-secondary)]">
									{t("connectors.overview.count", { count: section.entries.length })}
								</span>
							}
							chevron
							onClick={() => select(section.key)}
						/>
					))}
				</ListGroup>
			)}
			<div className="flex flex-wrap items-center gap-[var(--spacing-3)]">
				<Button variant="link" onClick={() => browse("custom")}>
					<Plus size={ICON_SIZE.sm} />
					{t("connectors.overview.other")}
				</Button>
				{manage}
				<Button variant="link" onClick={() => browse("recommended")}>
					{t("connectors.overview.browse")}
				</Button>
			</div>
		</>
	);
}
