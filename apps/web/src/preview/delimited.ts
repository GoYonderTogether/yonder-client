import Papa from "papaparse";
export function parseTable(name: string, text: string, tsv: boolean) {
	if (text.length > 1024 * 1024) return;
	const rows: string[][] = [];
	let columns = 0,
		failed = false;
	Papa.parse<string[]>(text, {
		delimiter: tsv ? "\t" : ",",
		step({ data, errors }, parser) {
			columns = Math.max(columns, data.length);
			if (errors.length || columns > 128 || rows.length >= 10000 || (rows.length + 1) * columns > 200000) {
				failed = true;
				parser.abort();
				return;
			}
			rows.push(data);
		},
	});
	if (rows.at(-1)?.length === 1 && rows.at(-1)?.[0] === "" && /[\r\n]$/.test(text)) rows.pop();
	return failed ? undefined : { name, rows, columns };
}
