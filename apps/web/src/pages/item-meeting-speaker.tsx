import { filterContacts } from "@yonder/chat-model";
import type { MeetingRecord, MeetingTranscriptSpeaker, Member } from "@yonder/protocol";
import { Avatar, Button, TextInput } from "@yonder/ui-components";
import { useContacts, useMeetingSpeaker, usePeopleDirectory, usePerson } from "@yonder/ui-data";
import { Pencil } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SpeakerDisplay } from "../features/meetings/speaker-display.ts";
import { EntityLink } from "./memory/memory-entity-link.tsx";

function Friends({ query, select }: { query: string; select: (friend: Member) => void }) {
	const { t } = useTranslation();
	const contacts = useContacts();
	const me = usePerson();
	if (contacts.isLoading) return <span role="status">{t("app.loading")}</span>;
	if (contacts.isError) return <span role="alert">{t("meetingRecorder.friendLoadFailed")}</span>;
	const people = contacts.data?.items.filter((member) => member.kind === "person" && member.id !== me?.id) ?? [];
	const friends = filterContacts(people, query.trim());
	if (!friends.length) return <span role="status">{t("meetingRecorder.noSpeakerFriends")}</span>;
	return (
		<div className="grid max-h-40 overflow-auto">
			{friends.map((friend) => (
				<Button key={friend.id} variant="ghost" className="min-w-0 justify-start" onClick={() => select(friend)}>
					<Avatar
						size={24}
						name={friend.displayName}
						src={friend.avatarUrl}
						kind={friend.kind}
						color={friend.avatarColor}
					/>
					<span className="truncate">{friend.displayName}</span>
				</Button>
			))}
		</div>
	);
}

type Label = NonNullable<MeetingRecord["speakerLabels"]>[number];

function EditSpeaker({
	id,
	speaker,
	label,
	close,
}: {
	id: string;
	speaker: MeetingTranscriptSpeaker;
	label: Label | undefined;
	close: () => void;
}) {
	const { t } = useTranslation();
	const [name, setName] = useState(label?.name ?? "");
	const [memberId, setMemberId] = useState(label?.memberId);
	const [entityId, setEntityId] = useState(label?.entityId);
	const save = useMeetingSpeaker(id);
	const input = useId();
	const picking = !memberId && name.startsWith("@");
	const peopleQuery = usePeopleDirectory(picking ? "" : name, !picking && !memberId && !entityId);
	const matchingPeople = (peopleQuery.data?.people ?? []).slice(0, 6);
	const tooLong = [...name.trim()].length > 50;
	const valid = !picking && !tooLong && !!name.trim();
	const editor = useRef<HTMLFieldSetElement>(null);
	useLayoutEffect(() => {
		const panel = editor.current;
		if (!panel) return;
		// The frame reserves the floating composer via scroll-padding. Keep outer panes still.
		const options = { block: "center", container: "nearest" } as const;
		const reveal = () => panel.scrollIntoView(options);
		const onKeyboard = () => {
			if (panel.contains(document.activeElement)) reveal();
		};
		reveal();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reveal);
		observer?.observe(panel);
		window.visualViewport?.addEventListener("resize", onKeyboard);
		return () => {
			observer?.disconnect();
			window.visualViewport?.removeEventListener("resize", onKeyboard);
		};
	}, []);
	function submit(reset: boolean) {
		save.mutate(
			{
				...speaker,
				name: reset ? "" : name.trim(),
				...(!reset && memberId ? { memberId } : !reset && entityId ? { entityId } : {}),
			},
			{ onSuccess: close },
		);
	}
	return (
		<fieldset
			ref={editor}
			disabled={save.isPending}
			className="grid min-w-0 basis-full gap-[var(--spacing-2)] rounded-[var(--radius-card)] bg-[var(--color-bg-surface)] p-[var(--spacing-3)]"
		>
			<span>{t("meetingRecorder.speakerScope", { ...speaker })}</span>
			<TextInput
				id={input}
				aria-label={t("meetingRecorder.speakerName")}
				placeholder={t("meetingRecorder.speakerName")}
				value={name}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing) return;
					if (event.key === "Escape") {
						event.stopPropagation();
						close();
					}
					if (event.key === "Enter") {
						event.preventDefault();
						if (valid) submit(false);
					}
				}}
				onChange={(event) => {
					setName(event.target.value);
					setMemberId(undefined);
					setEntityId(undefined);
				}}
				trailing={
					memberId ? (
						<Button variant="ghost" size="sm" onClick={() => setMemberId(undefined)}>
							{t("meetingRecorder.unlinkFriend")}
						</Button>
					) : entityId ? (
						<Button variant="ghost" size="sm" onClick={() => setEntityId(undefined)}>
							{t("meetingRecorder.unlinkPerson")}
						</Button>
					) : (
						<Button
							variant="ghost"
							size="sm"
							aria-label={t("meetingRecorder.pickFriend")}
							onClick={() => {
								setName(picking ? "" : "@");
								document.getElementById(input)?.focus({ preventScroll: true });
							}}
						>
							@
						</Button>
					)
				}
			/>
			{picking ? (
				<Friends
					query={name.slice(1)}
					select={(friend) => {
						setName(friend.displayName);
						setMemberId(friend.id);
						setEntityId(undefined);
					}}
				/>
			) : !memberId && !entityId && matchingPeople.length > 0 ? (
				<fieldset className="grid max-h-40 overflow-auto border-0 p-0" aria-label={t("meetingRecorder.matchingPeople")}>
					{matchingPeople.map((person) => (
						<Button
							key={person.id}
							variant="ghost"
							size="sm"
							className="min-w-0 justify-start"
							onClick={() => {
								setName(person.name);
								setEntityId(person.id);
								setMemberId(undefined);
							}}
						>
							<Avatar size={24} name={person.name} />
							<span className="truncate">{person.name}</span>
						</Button>
					))}
				</fieldset>
			) : null}
			{tooLong || save.isError ? (
				<span role="alert" className="text-[var(--color-danger)]">
					{t(tooLong ? "meetingRecorder.speakerTooLong" : "meetingRecorder.speakerSaveFailed")}
				</span>
			) : null}
			<div className="flex flex-wrap justify-end gap-[var(--spacing-1)]">
				{label ? (
					<Button variant="ghost" size="sm" className="me-auto" onClick={() => submit(true)}>
						{t("meetingRecorder.resetSpeaker")}
					</Button>
				) : null}
				<Button variant="ghost" size="sm" onClick={close}>
					{t("app.cancel")}
				</Button>
				<Button variant="primary" size="sm" disabled={!valid} onClick={() => submit(false)}>
					{t("app.save")}
				</Button>
			</div>
		</fieldset>
	);
}

export function MeetingSpeaker({
	meeting,
	speaker,
	display,
}: {
	meeting: MeetingRecord;
	speaker: MeetingTranscriptSpeaker;
	display: ReturnType<SpeakerDisplay>;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const label = meeting.speakerLabels?.find(
		({ batch, number }) => batch === speaker.batch && number === speaker.number,
	);
	const name = label
		? label.memberId
			? `@${label.name}`
			: label.name
		: t(display === "scoped" ? "meetingRecorder.scopedSpeaker" : "meetingRecorder.liveSpeaker", { ...speaker });
	return (
		<>
			{label?.entityId ? (
				<span className="inline-flex max-w-full items-center gap-[var(--spacing-1)]">
					<EntityLink id={label.entityId} text={label.name} state="confirmed" />
					<Button
						variant="ghost"
						size="sm"
						className="px-0 text-[var(--color-text-secondary)]"
						aria-expanded={open}
						aria-label={t("meetingRecorder.editSpeaker", { name })}
						onClick={() => setOpen(!open)}
					>
						<Pencil size={12} aria-hidden />
					</Button>
				</span>
			) : (
				<Button
					variant="ghost"
					size="sm"
					className="max-w-full gap-[var(--spacing-1)] px-0 text-[var(--color-text-secondary)]"
					aria-expanded={open}
					aria-label={t("meetingRecorder.editSpeaker", { name })}
					onClick={() => setOpen(!open)}
				>
					{label || display !== "quiet" || open ? <strong className="truncate">{name}</strong> : null}
					<Pencil size={12} aria-hidden />
				</Button>
			)}
			{open ? (
				<EditSpeaker
					key={`${meeting.id}:${speaker.batch}:${speaker.number}`}
					id={meeting.id}
					speaker={speaker}
					label={label}
					close={() => setOpen(false)}
				/>
			) : null}
		</>
	);
}
