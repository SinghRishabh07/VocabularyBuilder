import { prisma } from "$lib/prisma";
import { peekDailyWord } from "$lib/server/dailyWord";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals }) => {
    if (!locals.user) {
        return { recentWords: [], readyToRevise: 0, todaysWord: null };
    }

    const [recentWords, readyToRevise, todaysWord] = await Promise.all([
        prisma.word.findMany({
            where: { userId: locals.user.id },
            take: 9,
            orderBy: {
                createdAt: "desc",
            },
            include: {
                meanings: { include: { examples: true } },
            },
        }),
        prisma.word.count({
            where: { userId: locals.user.id, reviewDueAt: { lte: new Date() } },
        }),
        // Only reads an already-picked word; picking happens on /word-of-the-day
        peekDailyWord(locals.user.id).catch(() => null),
    ]);

    return { recentWords, readyToRevise, todaysWord };
};
