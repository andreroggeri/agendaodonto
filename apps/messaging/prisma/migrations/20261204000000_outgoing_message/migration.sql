-- CreateEnum
CREATE TYPE "OutgoingStatus" AS ENUM ('in_progress', 'sent', 'no_whatsapp', 'failed');

-- CreateTable
CREATE TABLE "OutgoingMessage" (
    "reference" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "status" "OutgoingStatus" NOT NULL,
    "reason" TEXT,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutgoingMessage_pkey" PRIMARY KEY ("reference")
);

