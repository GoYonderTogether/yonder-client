/** String prefixes belong to application records. Legacy databases have no session key. */
const DATABASE = "yonder-chat";
const SESSION_KEY = 0;
type Connection = { db: IDBDatabase; session: string | undefined };
let connection: Promise<Connection> | undefined;
// A forced IndexedDB close invalidates the handle, not this tab's login.
let pinned: Pick<Connection, "session"> | undefined;
let generation = 0;
export const chatCacheGeneration = () => generation;

function connect(): Promise<Connection> {
	if (!globalThis.indexedDB) return Promise.reject(new Error("local_storage_unavailable"));
	connection ??= new Promise<Connection>((resolve, reject) => {
		const request = indexedDB.open(DATABASE, 1);
		request.onupgradeneeded = () => request.result.createObjectStore("records");
		request.onsuccess = () => {
			const db = request.result;
			db.onclose = () => {
				connection = undefined;
			};
			const read = db.transaction("records").objectStore("records").get(SESSION_KEY);
			read.onsuccess = () => {
				pinned ??= { session: read.result };
				resolve({ db, ...pinned });
			};
			read.onerror = () => {
				db.close();
				reject(read.error);
			};
		};
		request.onerror = () => reject(request.error);
		request.onblocked = () => reject(new Error("local_storage_blocked"));
	}).catch((error) => {
		connection = undefined;
		throw error;
	});
	return connection;
}

/** Pin this document to its original session, including callers that open their own transactions. */
export async function openChatCache(): Promise<Pick<IDBDatabase, "transaction">> {
	const { db, session } = await connect();
	return {
		transaction(...args) {
			const tx = db.transaction(...args);
			// IndexedDB delivers requests in order. Abort before any caller can observe or change a newer session.
			const check = tx.objectStore("records").get(SESSION_KEY);
			check.onsuccess = () => {
				if (check.result !== session) tx.abort();
			};
			return tx;
		},
	};
}

export async function readChatCache<T>(key: string): Promise<T | undefined> {
	const db = await openChatCache();
	return new Promise((resolve, reject) => {
		const request = db.transaction("records").objectStore("records").get(key);
		request.onsuccess = () => resolve(request.result as T | undefined);
		request.onerror = () => reject(request.error);
	});
}

export async function writeChatCache(key: string, value: unknown, current = generation): Promise<void> {
	const db = await openChatCache();
	if (generation !== current) return;
	return new Promise((resolve, reject) => {
		const transaction = db.transaction("records", "readwrite");
		transaction.objectStore("records").put(value, key);
		transaction.oncomplete = () => resolve();
		transaction.onabort = () => reject(transaction.error ?? new Error("session_changed"));
	});
}

export async function updateChatCache<T>(
	key: string,
	update: (value: T | undefined) => T | undefined,
	current = generation,
): Promise<T | undefined> {
	const db = await openChatCache();
	if (generation !== current) return;
	return new Promise((resolve, reject) => {
		const transaction = db.transaction("records", "readwrite");
		const store = transaction.objectStore("records");
		const request = store.get(key);
		let value: T | undefined;
		request.onsuccess = () => {
			if (generation !== current) return;
			value = update(request.result as T | undefined);
			if (value === undefined) store.delete(key);
			else store.put(value, key);
		};
		transaction.oncomplete = () => resolve(value);
		transaction.onabort = () => reject(transaction.error ?? new Error("session_changed"));
	});
}

export async function removeChatCache(key: string): Promise<void> {
	const db = await openChatCache();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction("records", "readwrite");
		transaction.objectStore("records").delete(key);
		transaction.oncomplete = () => resolve();
		transaction.onabort = () => reject(transaction.error ?? new Error("session_changed"));
	});
}

export async function listChatCache<T>(prefix: string): Promise<T[]> {
	const db = await openChatCache();
	return new Promise((resolve, reject) => {
		const request = db
			.transaction("records")
			.objectStore("records")
			.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
		request.onsuccess = () => resolve(request.result as T[]);
		request.onerror = () => reject(request.error);
	});
}

export async function chatCacheKeys(prefix: string): Promise<string[]> {
	const db = await openChatCache();
	return new Promise((resolve, reject) => {
		const request = db
			.transaction("records")
			.objectStore("records")
			.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
		request.onsuccess = () => resolve(request.result.filter((key): key is string => typeof key === "string"));
		request.onerror = () => reject(request.error);
	});
}

/** False means another document has already replaced this session. Leave its offline profile alone. */
export async function clearChatCache(reason: "logout" | "login" = "logout"): Promise<boolean> {
	generation++;
	if (!globalThis.indexedDB) return true;
	const { db, session } = await connect();
	const next = crypto.randomUUID();
	return new Promise<boolean>((resolve, reject) => {
		const transaction = db.transaction("records", "readwrite");
		const store = transaction.objectStore("records");
		const check = store.get(SESSION_KEY);
		check.onsuccess = () => {
			// A delayed logout in another tab must not erase a later login.
			if (reason === "logout" && check.result !== session) return;
			store.clear();
			store.put(next, SESSION_KEY);
		};
		transaction.oncomplete = () => {
			if (reason === "login") {
				pinned = { session: next };
				connection = Promise.resolve({ db, ...pinned });
			}
			resolve(reason === "login" || check.result === session);
		};
		transaction.onabort = () => reject(transaction.error ?? new Error("local_storage_unavailable"));
	});
}

export const attachmentSourceKey = (owner: string, id: string) => `attachment-source:${owner}:${id}`;
export const attachmentCacheKey = (owner: string, id: string) => `blob:${owner}:${id}`;
export const outboxCacheKey = (owner: string, conversation: string, nonce = "") =>
	`outbox:${owner}:${conversation}:${nonce}`;

export const LOCAL_OUTBOX_ATTACHMENT = "outbox-attachment:";

export async function readOutgoingAttachment(owner: string, id: string): Promise<Blob | undefined> {
	const [conversation, nonce, index] = id.slice(LOCAL_OUTBOX_ATTACHMENT.length).split(":");
	if (!conversation || !nonce || index === undefined) return;
	const record = await readChatCache<{ files: { blob: Blob }[] }>(
		outboxCacheKey(owner, decodeURIComponent(conversation), decodeURIComponent(nonce)),
	);
	return record?.files?.[Number(index)]?.blob;
}

export async function discardOutgoingDraftRecords(owner: string, conversation: string, through?: string) {
	const current = generation;
	const db = await openChatCache();
	if (current !== generation) return;
	const prefix = outboxCacheKey(owner, conversation);
	return new Promise<void>((resolve, reject) => {
		const transaction = db.transaction("records", "readwrite");
		const request = transaction.objectStore("records").openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
		request.onsuccess = () => {
			const cursor = request.result;
			if (!cursor || current !== generation) return;
			const message = cursor.value.message as { createdAt: string } | undefined;
			if (message && (!through || message.createdAt <= through)) cursor.delete();
			cursor.continue();
		};
		transaction.oncomplete = () => resolve();
		transaction.onabort = () => reject(transaction.error ?? new Error("session_changed"));
	});
}
