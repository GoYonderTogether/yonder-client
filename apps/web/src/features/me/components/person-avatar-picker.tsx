import type { MeResponse } from "@yonder/protocol";
import { Avatar, Button, PERSON_PRESETS, personPreset } from "@yonder/ui-components";
import { useUploadAvatar } from "@yonder/ui-data";
import { Camera } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useObjectUrl } from "../../../lib/use-object-url.ts";

const TYPES = ["image/png", "image/jpeg", "image/webp"];

// Avatar storage uses the first 16 hexadecimal digits of the PNG's SHA-256 digest.
const PRESET_HASHES = [
	"b82c4a0ceb6103fe",
	"c4e38b13151fd8f1",
	"b5bcf1f2f97ce45c",
	"d8511e07605fc834",
	"4fe11140a2830c99",
	"732350f295f1b4a8",
];

function storedPortrait(member: MeResponse["member"]) {
	if (!member.avatarUrl) return personPreset(member.id);
	const path = member.avatarUrl.split(/[?#]/, 1)[0] ?? "";
	const hash = /\/avatars\/[^/]+\/([a-f0-9]{16})\.png$/.exec(path)?.[1];
	return (hash && PERSON_PRESETS[PRESET_HASHES.indexOf(hash)]) || member.avatarUrl;
}

async function presetFile(src: string) {
	const response = await fetch(src);
	if (!response.ok) throw new Error("Could not load portrait");
	return new File([await response.arrayBuffer()], "portrait.png", { type: "image/png" });
}

export function usePersonAvatar(member: MeResponse["member"]) {
	const upload = useUploadAvatar();
	const [choice, setChoice] = useState<string | File | null>(null);
	const preview = useObjectUrl(choice instanceof File ? choice : undefined);
	const original = storedPortrait(member);
	const src = typeof choice === "string" ? choice : preview || original;

	async function save() {
		if (!choice) return;
		await upload.mutateAsync(typeof choice === "string" ? await presetFile(choice) : choice);
		setChoice(null);
	}

	return {
		src,
		changed: choice !== null,
		hasPhoto: !!(choice || member.avatarUrl),
		select: (value: string | File | null) => setChoice(value === original ? null : value),
		save,
	};
}

interface PickerProps {
	draft: ReturnType<typeof usePersonAvatar>;
	name: string;
	onEdit: (error: string) => void;
	setup?: boolean;
	disabled?: boolean;
}

export function PersonAvatarPicker({ draft, name, onEdit, setup, disabled }: PickerProps) {
	const { t } = useTranslation();
	const input = useRef<HTMLInputElement>(null);
	function choose(value: string | File | null) {
		onEdit("");
		draft.select(value);
	}

	return (
		<fieldset disabled={disabled} className="flex w-full min-w-0 flex-col items-center gap-3">
			<button
				type="button"
				className={
					setup ? "setup-portrait" : "relative size-20 cursor-pointer rounded-full [@media(max-height:600px)]:size-16"
				}
				aria-label={t(draft.hasPhoto ? "profile.changeAvatar" : "profile.setAvatar")}
				onClick={() => input.current?.click()}
			>
				<Avatar name={name} src={draft.src} size={80} className="size-full!" />
				<span
					aria-hidden="true"
					className={
						setup
							? "setup-portrait-edit"
							: "absolute bottom-0 end-0 grid size-6 place-items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] shadow-sm"
					}
				>
					<Camera size={setup ? 16 : 13} />
				</span>
			</button>
			<div className="grid w-full max-w-xs grid-cols-6">
				{PERSON_PRESETS.map((src, index) => (
					<button
						key={src}
						type="button"
						aria-label={t("profile.avatarPreset", { number: index + 1 })}
						aria-pressed={draft.src === src}
						onClick={() => choose(src)}
						className="aspect-square w-full cursor-pointer rounded-full border-2 border-transparent p-[3px] enabled:hover:border-[var(--color-border-strong)] aria-pressed:border-[var(--color-text-primary)] aria-pressed:enabled:hover:border-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60 motion-safe:transition-transform motion-safe:enabled:active:scale-95"
					>
						<img alt="" src={src} className="size-full rounded-full" draggable={false} />
					</button>
				))}
			</div>
			<div className="flex items-center justify-center gap-1">
				<Button variant="ghost" size="sm" type="button" onClick={() => input.current?.click()}>
					{t("profile.upload")}
				</Button>
				{draft.changed && (
					<Button variant="ghost" size="sm" type="button" onClick={() => choose(null)}>
						{t("profile.undoAvatar")}
					</Button>
				)}
			</div>
			<input
				hidden
				type="file"
				ref={input}
				accept={TYPES.join(",")}
				aria-label={t("profile.avatar")}
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (!file) return;
					if (!TYPES.includes(file.type)) return onEdit(t("profile.avatarWrongType"));
					choose(file);
				}}
			/>
		</fieldset>
	);
}
