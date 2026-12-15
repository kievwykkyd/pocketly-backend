-- Additive migration for frontend final alignment:
-- 1. Optional accounts.frozen_until timestamp
-- 2. Optional notifications.reference_code & notifications.pocket_id + expanded notification types
-- 3. New support_requests table for customer support & account closure workflow

-- AlterTable: accounts
ALTER TABLE "accounts"
    ADD COLUMN "frozen_until" TIMESTAMPTZ(6);

-- AlterTable: notifications
ALTER TABLE "notifications"
    ADD COLUMN "reference_code" VARCHAR(30),
    ADD COLUMN "pocket_id" UUID;

ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_pocket_id_fkey"
    FOREIGN KEY ("pocket_id") REFERENCES "pockets"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "notifications"
    DROP CONSTRAINT IF EXISTS "notifications_type_check";

ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_type_check"
    CHECK ("type" IN (
        'cap_reached',
        'cap_warning',
        'pocket_goal_hit',
        'transfer_received',
        'slip_processed',
        'account_frozen',
        'account_closed',
        'account_active',
        'support_request_resolved'
    ));

-- CreateTable: support_requests
CREATE TABLE "support_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "account_id" UUID,
    "ticket_code" VARCHAR(16) NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "topic" VARCHAR(30) NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "related_reference" VARCHAR(30),
    "status" VARCHAR(15) NOT NULL DEFAULT 'pending',
    "resolution_note" VARCHAR(280),
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_requests_ticket_code_key" ON "support_requests"("ticket_code");
CREATE INDEX "support_requests_user_id_created_at_idx" ON "support_requests"("user_id", "created_at" DESC);
CREATE INDEX "support_requests_status_created_at_idx" ON "support_requests"("status", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "support_requests"
    ADD CONSTRAINT "support_requests_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "support_requests"
    ADD CONSTRAINT "support_requests_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "accounts"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "support_requests"
    ADD CONSTRAINT "support_requests_resolved_by_fkey"
    FOREIGN KEY ("resolved_by") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Check Constraints: support_requests
ALTER TABLE "support_requests"
    ADD CONSTRAINT "support_requests_type_check" CHECK ("type" IN ('general', 'close_account')),
    ADD CONSTRAINT "support_requests_topic_check" CHECK ("topic" IN ('cash_in', 'cash_out', 'transfer', 'pockets', 'account', 'other')),
    ADD CONSTRAINT "support_requests_status_check" CHECK ("status" IN ('pending', 'resolved'));
