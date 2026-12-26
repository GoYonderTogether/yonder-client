const MAX_PACKETS = 300;
type Scope = { ownerId: string; id: string };
let stopped:
	| { ownerId: string; id: string; readerId: string; read: (readerId: string, release: boolean) => Promise<Uint8Array> }
	| undefined;

export function readStoppedBrowserMeetingPreview(ownerId: string, id: string, readerId: string, release: boolean) {
	const tail = stopped;
	if (tail?.ownerId === ownerId && tail.id === id && tail.readerId === readerId) return tail.read(readerId, release);
}

export function browserMeetingPreview(scope: Scope, prebuffer: boolean) {
	let ended = false;
	let reader: { id: string; packets: Uint8Array[] } | undefined = prebuffer ? { id: "", packets: [] } : undefined;

	async function read(readerId: string, release: boolean): Promise<Uint8Array> {
		if (release) {
			if (reader?.id === readerId) {
				reader = undefined;
				if (stopped?.read === read) stopped = undefined;
			}
			return new Uint8Array();
		}
		if (reader?.id !== readerId) {
			if (ended) return new Uint8Array();
			if (reader?.id === "") reader.id = readerId;
			else reader = { id: readerId, packets: [] };
		}
		return reader.packets.shift() ?? new Uint8Array();
	}

	return {
		append(pcm: Uint8Array, startMs: number) {
			if (!reader || !pcm.byteLength) return;
			const packet = new Uint8Array(4 + pcm.byteLength);
			new DataView(packet.buffer).setUint32(0, Math.floor(startMs), true);
			packet.set(pcm, 4);
			if (reader.packets.length >= MAX_PACKETS) reader.packets.shift();
			reader.packets.push(packet);
		},
		finish() {
			ended = true;
			if (reader?.id) stopped = { ownerId: scope.ownerId, id: scope.id, readerId: reader.id, read };
		},
		read,
	};
}
