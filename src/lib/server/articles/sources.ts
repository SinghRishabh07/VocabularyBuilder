/**
 * Publications the Daily Article is drawn from. All are public RSS/Atom feeds
 * (no API keys). `weight` reflects how well a source's writing suits
 * vocabulary building: long-form essays and magazines rank above short news.
 */
import type { ArticleTopic } from "$lib/types";

export type ArticleSource = {
	id: string;
	name: string;
	feedUrl: string;
	topic: ArticleTopic;
	weight: number;
};

export const ARTICLE_SOURCES: readonly ArticleSource[] = [
	{ id: "aeon", name: "Aeon", feedUrl: "https://aeon.co/feed.rss", topic: "history-culture", weight: 1.0 },
	{ id: "psyche", name: "Psyche", feedUrl: "https://psyche.co/feed", topic: "psychology", weight: 1.0 },
	{ id: "quanta", name: "Quanta Magazine", feedUrl: "https://www.quantamagazine.org/feed/", topic: "science-technology", weight: 1.0 },
	{ id: "knowable", name: "Knowable Magazine", feedUrl: "https://knowablemagazine.org/rss", topic: "science-technology", weight: 0.9 },
	{ id: "conversation", name: "The Conversation", feedUrl: "https://theconversation.com/global/articles.atom", topic: "general", weight: 0.85 },
	{ id: "smithsonian", name: "Smithsonian Magazine", feedUrl: "https://www.smithsonianmag.com/rss/latest_articles/", topic: "history-culture", weight: 0.85 },
	{ id: "sciam", name: "Scientific American", feedUrl: "https://www.scientificamerican.com/platform/syndication/rss/", topic: "science-technology", weight: 0.8 },
	{ id: "bbc-science", name: "BBC News", feedUrl: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml", topic: "environment", weight: 0.55 },
	{ id: "bbc-business", name: "BBC News", feedUrl: "https://feeds.bbci.co.uk/news/business/rss.xml", topic: "economics-business", weight: 0.55 },
	{ id: "bbc-world", name: "BBC News", feedUrl: "https://feeds.bbci.co.uk/news/world/rss.xml", topic: "international-affairs", weight: 0.5 },
];

const TOPIC_KEYWORDS: [ArticleTopic, RegExp][] = [
	["environment", /\b(climate|environment\w*|ecolog\w*|emission\w*|carbon|biodiversity|conservation|wildlife|pollution|sustainab\w*|renewable\w*|ocean\w*|species)\b/i],
	["economics-business", /\b(econom\w*|business|market\w*|inflation|trade|tariff\w*|financ\w*|bank\w*|invest\w*|compan(y|ies)|industry|labou?r|wages?|gdp)\b/i],
	["psychology", /\b(psycholog\w*|mental|mind|emotion\w*|behavio\w*|cognit\w*|anxiety|happiness|wellbeing|brain|personality)\b/i],
	["international-affairs", /\b(election\w*|government\w*|diplomac\w*|minister|president|nato|united nations|war|conflict|sanction\w*|treaty|geopolitic\w*|foreign)\b/i],
	["history-culture", /\b(histor\w*|ancient|archaeolog\w*|museum|art|artist|literature|philosoph\w*|culture|medieval|empire|century)\b/i],
	["science-technology", /\b(scien\w*|physics|biolog\w*|chemistr\w*|astronom\w*|technolog\w*|\bai\b|artificial intelligence|computer\w*|mathemat\w*|genetic\w*|quantum|space|research\w*)\b/i],
];

/** Refine a source's default topic from the item's categories and title. */
export function classifyTopic(defaultTopic: ArticleTopic, categories: string[], title: string): ArticleTopic {
	const text = `${categories.join(" ")} ${title}`;
	for (const [topic, re] of TOPIC_KEYWORDS) {
		if (re.test(categories.join(" "))) return topic;
	}
	if (defaultTopic !== "general") return defaultTopic;
	for (const [topic, re] of TOPIC_KEYWORDS) {
		if (re.test(text)) return topic;
	}
	return defaultTopic;
}
