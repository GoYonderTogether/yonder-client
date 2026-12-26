import type { AgentCard } from "@yonder/protocol";

type PhotoRecapCardBody = Extract<AgentCard["body"], { type: "photo_recap" }>;
type PhotoRecapMonth = PhotoRecapCardBody["months"][number];

export interface RecapYearEvidence {
	year: string;
	total: number;
	active: number;
	peak: number;
}

export interface RecapEvidence {
	years: RecapYearEvidence[];
	sameMonth: PhotoRecapMonth[];
	videos: PhotoRecapMonth[];
}

export function recapEvidence(months: readonly PhotoRecapMonth[]): RecapEvidence {
	const byYear = new Map<string, { total: number; active: number; peak: number }>();
	const byCalMonth = new Map<string, PhotoRecapMonth[]>();
	const videoMonths: PhotoRecapMonth[] = [];
	let videoTotal = 0;
	let videoPeak = 0;

	for (const row of months) {
		const count = row.photos + row.videos;
		if (count > 0) {
			const year = row.month.slice(0, 4);
			const y = byYear.get(year);
			if (y) {
				y.total += count;
				y.active += 1;
				if (count > y.peak) y.peak = count;
			} else {
				byYear.set(year, { total: count, active: 1, peak: count });
			}

			const calMonth = row.month.slice(5, 7);
			const list = byCalMonth.get(calMonth);
			if (list) {
				list.push(row);
			} else {
				byCalMonth.set(calMonth, [row]);
			}
		}

		if (row.videos > 0) {
			videoMonths.push(row);
			videoTotal += row.videos;
			if (row.videos > videoPeak) videoPeak = row.videos;
		}
	}

	const qualifiedYears: RecapYearEvidence[] = [];
	for (const [year, stat] of byYear) {
		if (stat.active >= 9 && stat.peak * 2 <= stat.total) {
			qualifiedYears.push({ year, total: stat.total, active: stat.active, peak: stat.peak });
		}
	}
	qualifiedYears.sort((a, b) => a.year.localeCompare(b.year));

	let years: RecapYearEvidence[] = [];
	if (qualifiedYears.length >= 2) {
		let minTotal = Infinity;
		let maxTotal = -Infinity;
		for (const y of qualifiedYears) {
			if (y.total < minTotal) minTotal = y.total;
			if (y.total > maxTotal) maxTotal = y.total;
		}
		if ((maxTotal - minTotal) * 5 >= maxTotal) {
			years = qualifiedYears;
		}
	}

	let bestSameMonth: { min: number; num: number; rows: PhotoRecapMonth[] } | null = null;
	for (const [calMonth, rows] of byCalMonth) {
		if (rows.length < 3) continue;
		let valid = true;
		let sum = 0;
		let max = 0;
		let min = Infinity;
		for (const row of rows) {
			const c = row.photos + row.videos;
			if (c < 10) {
				valid = false;
				break;
			}
			sum += c;
			if (c > max) max = c;
			if (c < min) min = c;
		}
		if (!valid || max * 2 > sum) continue;
		const num = Number(calMonth);
		if (bestSameMonth === null || min > bestSameMonth.min || (min === bestSameMonth.min && num < bestSameMonth.num)) {
			bestSameMonth = { min, num, rows: [...rows] };
		}
	}
	const sameMonth = bestSameMonth ? bestSameMonth.rows : [];

	let videos: PhotoRecapMonth[] = [];
	if (videoMonths.length >= 4 && videoTotal > 0 && videoPeak * 4 <= videoTotal) {
		videos = [...videoMonths].sort((a, b) => b.videos - a.videos || b.month.localeCompare(a.month)).slice(0, 3);
	}

	return { years, sameMonth, videos };
}
