/** Trimmed-down copies of real feed formats used by the article tests. */

export const RSS_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
  <title>Example Magazine</title>
  <item>
    <title><![CDATA[The Ubiquitous Ambiguity of Memory]]></title>
    <link>https://magazine.example/essays/memory?utm_source=rss&amp;utm_medium=feed</link>
    <pubDate>Sun, 29 Nov 2026 10:00:00 GMT</pubDate>
    <category><![CDATA[Psychology]]></category>
    <description><![CDATA[<p><img src="https://img.example/memory.jpg" alt="" /></p><p>Our recollections are malleable, idiosyncratic and surprisingly ephemeral &mdash; and that may be a feature.</p><p>The post <a href="#">Memory</a> first appeared on <a href="#">Example</a>.</p>]]></description>
    <content:encoded><![CDATA[<p>Memory is a reconstructive, not reproductive, process.</p><script>alert(1)</script><p>Researchers have repeatedly corroborated this, and the implications for eyewitness testimony are profound.</p>]]></content:encoded>
  </item>
  <item>
    <title>A video about grasshoppers</title>
    <link>https://magazine.example/videos/grasshoppers</link>
    <pubDate>Sun, 29 Nov 2026 11:00:00 GMT</pubDate>
    <description>Slowed down and zoomed in, the dazzling legwork of grasshoppers makes for a beautifully efficient exit.</description>
  </item>
  <item>
    <description>Broken item without title or link</description>
  </item>
</channel>
</rss>`;

export const ATOM_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:news.example,2011:article/1</id>
    <published>2026-11-30T06:00:00Z</published>
    <link rel="alternate" type="text/html" href="https://news.example/articles/election-1"/>
    <title>Spain&#8217;s election: a precarious coalition emerges</title>
    <category term="Politics"/>
    <summary type="html">&lt;p&gt;An &lt;em&gt;unprecedented&lt;/em&gt; result leaves the government in a precarious position.&lt;/p&gt;</summary>
    <content type="html">&lt;p&gt;Long body text paragraph one.&lt;/p&gt;</content>
  </entry>
</feed>`;

/** A long, vocabulary-rich body so it passes the "full content" threshold. */
export const LONG_BODY = Array.from(
	{ length: 30 },
	(_, i) =>
		`Paragraph ${i + 1}: Scientists corroborated the hypothesis that ubiquitous microorganisms precipitate ephemeral yet consequential ecological transformations.`,
).join(" ");

export function rssWith(items: { title: string; url: string; date: string; description: string; content?: string; category?: string }[]) {
	return `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>${items
		.map(
			(i) => `<item><title><![CDATA[${i.title}]]></title><link>${i.url}</link><pubDate>${i.date}</pubDate>${
				i.category ? `<category>${i.category}</category>` : ""
			}<description><![CDATA[<p>${i.description}</p>]]></description>${
				i.content ? `<content:encoded><![CDATA[<p>${i.content}</p>]]></content:encoded>` : ""
			}</item>`,
		)
		.join("")}</channel></rss>`;
}
