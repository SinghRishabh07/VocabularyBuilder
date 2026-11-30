-- AlterTable: synonyms / antonyms on saved words.
-- Existing rows get empty arrays and a NULL "fetched" timestamp, so they keep
-- working unchanged and are enriched lazily the first time they are viewed or revised.
ALTER TABLE "Word" ADD COLUMN     "antonyms" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "relationsFetchedAt" TIMESTAMP(3),
ADD COLUMN     "synonyms" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "DailyWord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "word" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'dictionary',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyWord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyArticle" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "imageUrl" TEXT,
    "readingMinutes" INTEGER,
    "bodyText" TEXT NOT NULL,
    "words" JSONB NOT NULL DEFAULT '[]',
    "engine" TEXT NOT NULL DEFAULT 'none',
    "extractedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyArticle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailyWord_userId_word_idx" ON "DailyWord"("userId", "word");

-- CreateIndex
CREATE UNIQUE INDEX "DailyWord_userId_date_key" ON "DailyWord"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyArticle_date_key" ON "DailyArticle"("date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyArticle_url_key" ON "DailyArticle"("url");

-- AddForeignKey
ALTER TABLE "DailyWord" ADD CONSTRAINT "DailyWord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
