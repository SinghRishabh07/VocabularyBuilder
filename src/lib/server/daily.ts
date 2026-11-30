/**
 * Helpers shared by the daily features (Word of the Day, Daily Article).
 * Days are UTC calendar days, matching streaks and progress elsewhere in the app.
 */

/** YYYY-MM-DD for the UTC day containing `d`. */
export function utcDayKey(d: Date = new Date()): string {
	return d.toISOString().slice(0, 10);
}

/** FNV-1a: small, stable string hash (same input → same seed on every server). */
export function hashString(s: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** mulberry32 PRNG: deterministic numbers in [0, 1) from a seed. */
export function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Fisher–Yates shuffle driven by a string seed — same seed, same order. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
	const rand = seededRandom(hashString(seed));
	const a = [...items];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[a[i], a[j]] = [a[j]!, a[i]!];
	}
	return a;
}

export function isUniqueViolation(err: unknown): boolean {
	return (err as { code?: string })?.code === "P2002";
}

/** fetch with a hard timeout (upstream APIs must never hang a request). */
export async function fetchWithTimeout(
	fetchFn: typeof fetch,
	url: string,
	timeoutMs: number,
	init: RequestInit = {},
): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetchFn(url, { ...init, signal: controller.signal });
	} finally {
		clearTimeout(timer);
	}
}
