/** Small HTML → text helpers shared by the article feeds and dictionary sources. */

const NAMED_ENTITIES: Record<string, string> = {
	amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
	ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…",
	mdash: "—", ndash: "–", eacute: "é", egrave: "è", aacute: "á",
	oacute: "ó", iacute: "í", uacute: "ú", ntilde: "ñ", ccedil: "ç",
	uuml: "ü", ouml: "ö", auml: "ä", copy: "©", reg: "®", trade: "™",
	laquo: "«", raquo: "»", middot: "·", bull: "•", shy: "",
};

export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
		if (code[0] === "#") {
			const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
			return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
		}
		return NAMED_ENTITIES[code.toLowerCase()] ?? m;
	});
}

/** HTML → readable plain text (paragraph breaks kept as newlines). */
export function htmlToText(html: string): string {
	return decodeEntities(
		html
			.replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
			.replace(/<!--[\s\S]*?-->/g, " ")
			.replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/blockquote)\s*\/?>/gi, "\n")
			.replace(/<[^>]+>/g, " "),
	)
		.replace(/[ \t\f\v ]+/g, " ")
		.replace(/ *\n */g, "\n")
		.replace(/\n{2,}/g, "\n")
		.trim();
}
