import type { MeetingRecording } from "../features/meetings/index.ts";

let opening: Promise<IDBDatabase> | undefined;

function database() {
	opening ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open("yonder-meeting-recorder", 1);
		request.onupgradeneeded = () => {
			const records = request.result.createObjectStore("records", { keyPath: ["ownerId", "id"] });
			records.createIndex("owner", "ownerId");
			request.result.createObjectStore("audio");
		};
		request.onerror = () => reject("storage_failed");
		request.onsuccess = () => {
			const db = request.result;
			db.onversionchange = () => {
				db.close();
				opening = undefined;
			};
			db.onclose = () => {
				opening = undefined;
			};
			resolve(db);
		};
	}).catch((cause) => {
		opening = undefined;
		throw cause;
	});
	return opening;
}

function result<T>(request: IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject("storage_failed");
	});
}

export async function listBrowserMeetings(ownerId: string): Promise<MeetingRecording[]> {
	const db = await database();
	return result(db.transaction("records").objectStore("records").index("owner").getAll(ownerId));
}

export async function saveBrowserMeeting(record: MeetingRecording, parts: Uint8Array<ArrayBuffer>[] = []) {
	const db = await database();
	const tx = db.transaction(["records", "audio"], "readwrite", { durability: "strict" });
	const done = new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject("storage_failed");
	});
	tx.objectStore("records").put(record);
	for (const [offset, bytes] of parts.entries()) {
		tx.objectStore("audio").put(bytes, [record.ownerId, record.id, record.segments.length - parts.length + offset]);
	}
	await done;
}

export async function readBrowserMeeting(ownerId: string, id: string, index: number): Promise<Uint8Array> {
	const db = await database();
	const bytes = await result(db.transaction("audio").objectStore("audio").get([ownerId, id, index]));
	if (!(bytes instanceof Uint8Array)) throw "audio_unavailable";
	return bytes;
}

export async function removeBrowserMeeting(ownerId: string, id: string): Promise<boolean> {
	const db = await database();
	const tx = db.transaction(["records", "audio"], "readwrite");
	const done = new Promise<boolean>((resolve, reject) => {
		let removed = false;
		tx.oncomplete = () => resolve(removed);
		tx.onabort = () => reject("storage_failed");
		const records = tx.objectStore("records");
		const request = records.get([ownerId, id]);
		request.onsuccess = () => {
			const record: MeetingRecording | undefined = request.result;
			if (
				record?.state !== "ended" ||
				record.backup ||
				record.error != null ||
				record.endedAt == null ||
				!record.segments.length
			)
				return;
			tx.objectStore("audio").delete(IDBKeyRange.bound([ownerId, id, 0], [ownerId, id, record.segments.length - 1]));
			records.delete([ownerId, id]);
			removed = true;
		};
	});
	return done;
}
