/**
 * Tiny in-memory stand-in for the Prisma client, covering just the queries the
 * daily-content, relations, words and review modules use. Lets unit tests run
 * without a database. Unique constraints throw `{ code: "P2002" }` like Prisma.
 */
type Row = Record<string, any>;
type Where = Record<string, any>;

function uniqueError(target: string) {
	return Object.assign(new Error(`Unique constraint failed on ${target}`), { code: "P2002" });
}

function matchValue(value: any, cond: any): boolean {
	if (cond === null) return value === null || value === undefined;
	if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
	if (typeof cond === "object" && !Array.isArray(cond)) {
		if ("in" in cond) return cond.in.includes(value);
		if ("isEmpty" in cond) return Array.isArray(value) && (value.length === 0) === cond.isEmpty;
		if ("has" in cond) return Array.isArray(value) && value.includes(cond.has);
		if ("some" in cond) return Array.isArray(value) && value.length > 0;
		if ("lte" in cond || "gte" in cond || "lt" in cond || "gt" in cond) {
			const v = value instanceof Date ? value.getTime() : value;
			const n = (x: any) => (x instanceof Date ? x.getTime() : x);
			if ("lte" in cond && !(v <= n(cond.lte))) return false;
			if ("gte" in cond && !(v >= n(cond.gte))) return false;
			if ("lt" in cond && !(v < n(cond.lt))) return false;
			if ("gt" in cond && !(v > n(cond.gt))) return false;
			return true;
		}
		if ("not" in cond) return !matchValue(value, cond.not);
	}
	return value === cond;
}

export function matches(row: Row, where: Where = {}): boolean {
	for (const [key, cond] of Object.entries(where)) {
		if (key === "OR") {
			if (!(cond as Where[]).some((w) => matches(row, w))) return false;
		} else if (key === "NOT") {
			if (matches(row, cond)) return false;
		} else if (key.includes("_") && cond && typeof cond === "object" && !("in" in cond)) {
			// compound unique key, e.g. userId_word: { userId, word }
			if (!matches(row, cond)) return false;
		} else if (!matchValue(row[key], cond)) {
			return false;
		}
	}
	return true;
}

function sortRows(rows: Row[], orderBy?: Row | Row[]): Row[] {
	if (!orderBy) return rows;
	const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
	return [...rows].sort((a, b) => {
		for (const o of orders) {
			const [k, dir] = Object.entries(o)[0] as [string, "asc" | "desc"];
			const av = a[k] instanceof Date ? a[k].getTime() : a[k];
			const bv = b[k] instanceof Date ? b[k].getTime() : b[k];
			if (av < bv) return dir === "asc" ? -1 : 1;
			if (av > bv) return dir === "asc" ? 1 : -1;
		}
		return 0;
	});
}

let seq = 0;
const id = () => `id-${++seq}`;

function table(opts: { defaults?: () => Row; unique?: string[][]; onCreate?: (data: Row) => Row } = {}) {
	const rows: Row[] = [];
	const checkUnique = (row: Row, ignore?: Row) => {
		for (const fields of opts.unique ?? []) {
			if (rows.some((r) => r !== ignore && fields.every((f) => r[f] === row[f]))) {
				throw uniqueError(fields.join(","));
			}
		}
	};
	return {
		rows,
		async findMany(args: { where?: Where; orderBy?: Row | Row[]; take?: number } = {}) {
			const out = sortRows(rows.filter((r) => matches(r, args.where)), args.orderBy);
			return args.take ? out.slice(0, args.take) : out;
		},
		async findUnique(args: { where: Where }) {
			return rows.find((r) => matches(r, args.where)) ?? null;
		},
		async findFirst(args: { where?: Where } = {}) {
			return rows.find((r) => matches(r, args.where)) ?? null;
		},
		async count(args: { where?: Where } = {}) {
			return rows.filter((r) => matches(r, args.where)).length;
		},
		async create(args: { data: Row }) {
			const data = opts.onCreate ? opts.onCreate(args.data) : args.data;
			const row = { id: id(), ...(opts.defaults?.() ?? {}), ...data };
			checkUnique(row);
			rows.push(row);
			return row;
		},
		async update(args: { where: Where; data: Row }) {
			const row = rows.find((r) => matches(r, args.where));
			if (!row) throw Object.assign(new Error("Record not found"), { code: "P2025" });
			const next = { ...row, ...args.data };
			checkUnique(next, row);
			Object.assign(row, args.data);
			return row;
		},
		async updateMany(args: { where: Where; data: Row }) {
			const hit = rows.filter((r) => matches(r, args.where));
			for (const r of hit) Object.assign(r, args.data);
			return { count: hit.length };
		},
	};
}

export function createFakeDb() {
	const db = {
		word: table({
			unique: [["userId", "word"]],
			defaults: () => ({
				createdAt: new Date(),
				isFavorite: false,
				kind: "word",
				synonyms: [],
				antonyms: [],
				relationsFetchedAt: null,
				reviewEase: 2.5,
				reviewInterval: 0,
				reviewDueAt: new Date(),
				lastReviewedAt: null,
				reviewCount: 0,
				correctCount: 0,
				lapseCount: 0,
			}),
			// Flatten Prisma's nested `meanings: { create: [...] }` into plain arrays
			onCreate: (data) => ({
				...data,
				meanings: (data.meanings?.create ?? data.meanings ?? []).map((m: Row) => ({
					id: id(),
					personalMeaning: null,
					...m,
					examples: m.examples?.create ?? m.examples ?? [],
				})),
			}),
		}),
		dailyWord: table({
			unique: [["userId", "date"]],
			defaults: () => ({ createdAt: new Date(), source: "dictionary" }),
		}),
		dailyArticle: table({
			unique: [["date"], ["url"]],
			defaults: () => ({
				createdAt: new Date(),
				words: [],
				engine: "none",
				extractedAt: null,
				imageUrl: null,
				readingMinutes: null,
				publishedAt: null,
			}),
		}),
		dailyIdioms: table({
			unique: [["userId", "date"]],
			defaults: () => ({ createdAt: new Date() }),
		}),
		user: table(),
		reviewSession: table({ defaults: () => ({ startedAt: new Date(), answeredCount: 0, correctCount: 0 }) }),
		reset() {
			for (const t of [db.word, db.dailyWord, db.dailyArticle, db.dailyIdioms, db.user, db.reviewSession]) t.rows.length = 0;
		},
	};
	return db;
}

export type FakeDb = ReturnType<typeof createFakeDb>;

/** A fetch stub routed by URL substring/regex. Unmatched URLs fail like a network error. */
export function fakeFetch(
	routes: [string | RegExp, (url: string) => Response | Promise<Response>][],
): typeof fetch & { calls: string[] } {
	const calls: string[] = [];
	const fn = (async (input: RequestInfo | URL) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		calls.push(url);
		for (const [pattern, handler] of routes) {
			if (typeof pattern === "string" ? url.includes(pattern) : pattern.test(url)) return handler(url);
		}
		throw new TypeError(`fetch failed: ${url}`);
	}) as typeof fetch & { calls: string[] };
	fn.calls = calls;
	return fn;
}

export const jsonResponse = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const textResponse = (body: string, contentType = "application/xml", status = 200) =>
	new Response(body, { status, headers: { "content-type": contentType } });
