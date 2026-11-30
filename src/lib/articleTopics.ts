import type { ArticleTopic } from "$lib/types";

/** Display names for Daily Article topics (shared by server and UI). */
export const TOPIC_LABELS: Record<ArticleTopic, string> = {
	"science-technology": "Science & Technology",
	"history-culture": "History & Culture",
	"economics-business": "Economics & Business",
	"international-affairs": "International Affairs",
	psychology: "Psychology & Behaviour",
	environment: "Environment & Climate",
	general: "General Knowledge",
};
