-- CreateEnum
CREATE TYPE "MessageSource" AS ENUM ('history', 'live');

-- CreateTable
CREATE TABLE "Message" (
    "remoteJid" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "fromMe" BOOLEAN NOT NULL,
    "participant" TEXT,
    "pushName" TEXT,
    "type" TEXT,
    "text" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "source" "MessageSource" NOT NULL,
    "raw" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("remoteJid","id","fromMe")
);

-- CreateIndex
CREATE INDEX "Message_remoteJid_timestamp_idx" ON "Message"("remoteJid", "timestamp");

