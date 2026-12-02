-- CreateEnum
CREATE TYPE "WordKind" AS ENUM ('word', 'idiom');

-- AlterEnum
ALTER TYPE "PartOfSpeech" ADD VALUE 'phrase';

-- AlterTable
ALTER TABLE "Word" ADD COLUMN     "kind" "WordKind" NOT NULL DEFAULT 'word';

-- CreateTable
CREATE TABLE "DailyIdioms" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyIdioms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyIdioms_userId_date_key" ON "DailyIdioms"("userId", "date");

-- CreateIndex
CREATE INDEX "Word_userId_kind_idx" ON "Word"("userId", "kind");

-- AddForeignKey
ALTER TABLE "DailyIdioms" ADD CONSTRAINT "DailyIdioms_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

