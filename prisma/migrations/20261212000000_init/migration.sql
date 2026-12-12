-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(255),
    "phone_number" VARCHAR(15) NOT NULL,
    "mpin_hash" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "role" VARCHAR(10) NOT NULL DEFAULT 'customer',
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "failed_login_count" SMALLINT NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "account_number" CHAR(10) NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "daily_cap" DECIMAL(12,2) NOT NULL DEFAULT 500.00,
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "req_pin_to_withdraw" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pockets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "target_amount" DECIMAL(12,2) NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "locked_until" DATE,
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pockets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "pocket_id" UUID,
    "counterparty_account_id" UUID,
    "type" VARCHAR(30) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "balance_after" DECIMAL(12,2) NOT NULL,
    "pocket_balance_after" DECIMAL(12,2),
    "reference_no" VARCHAR(30) NOT NULL,
    "idempotency_key" VARCHAR(64),
    "note" VARCHAR(140),
    "status" VARCHAR(10) NOT NULL DEFAULT 'completed',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spending_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "spend_date" DATE NOT NULL,
    "total_spent" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "spending_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "pocket_id" UUID,
    "type" VARCHAR(10) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference_code" VARCHAR(12) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "processed_by" UUID,
    "transaction_id" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "cash_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_banks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(80) NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "fee" DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "partner_banks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_transfers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "transaction_id" UUID NOT NULL,
    "partner_bank_id" UUID NOT NULL,
    "recipient_account_no" VARCHAR(30) NOT NULL,
    "recipient_name" VARCHAR(120) NOT NULL,
    "fee" DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "external_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" VARCHAR(30) NOT NULL,
    "message" VARCHAR(255) NOT NULL,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID,
    "action" VARCHAR(50) NOT NULL,
    "entity" VARCHAR(30),
    "entity_id" UUID,
    "ip_address" INET,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_number_key" ON "users"("phone_number");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_user_id_key" ON "accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_account_number_key" ON "accounts"("account_number");

-- CreateIndex
CREATE INDEX "pockets_account_id_idx" ON "pockets"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pockets_account_id_name_key" ON "pockets"("account_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_reference_no_key" ON "transactions"("reference_no");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_idempotency_key_key" ON "transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "transactions_account_id_created_at_idx" ON "transactions"("account_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "transactions_pocket_id_idx" ON "transactions"("pocket_id");

-- CreateIndex
CREATE INDEX "transactions_counterparty_account_id_idx" ON "transactions"("counterparty_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "spending_logs_account_id_spend_date_key" ON "spending_logs"("account_id", "spend_date");

-- CreateIndex
CREATE UNIQUE INDEX "cash_requests_reference_code_key" ON "cash_requests"("reference_code");

-- CreateIndex
CREATE UNIQUE INDEX "cash_requests_transaction_id_key" ON "cash_requests"("transaction_id");

-- CreateIndex
CREATE INDEX "cash_requests_account_id_status_idx" ON "cash_requests"("account_id", "status");

-- CreateIndex
CREATE INDEX "cash_requests_status_expires_at_idx" ON "cash_requests"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "partner_banks_code_key" ON "partner_banks"("code");

-- CreateIndex
CREATE UNIQUE INDEX "external_transfers_transaction_id_key" ON "external_transfers"("transaction_id");

-- CreateIndex
CREATE INDEX "external_transfers_partner_bank_id_idx" ON "external_transfers"("partner_bank_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_user_id_idx" ON "audit_logs"("user_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pockets" ADD CONSTRAINT "pockets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_pocket_id_fkey" FOREIGN KEY ("pocket_id") REFERENCES "pockets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_counterparty_account_id_fkey" FOREIGN KEY ("counterparty_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spending_logs" ADD CONSTRAINT "spending_logs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_requests" ADD CONSTRAINT "cash_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_requests" ADD CONSTRAINT "cash_requests_pocket_id_fkey" FOREIGN KEY ("pocket_id") REFERENCES "pockets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_requests" ADD CONSTRAINT "cash_requests_processed_by_fkey" FOREIGN KEY ("processed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_requests" ADD CONSTRAINT "cash_requests_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_partner_bank_id_fkey" FOREIGN KEY ("partner_bank_id") REFERENCES "partner_banks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Explicit SQL CHECK Constraints (3NF Financial & Domain Invariants)
ALTER TABLE "users"
    ADD CONSTRAINT "users_role_check" CHECK ("role" IN ('customer', 'cashier', 'admin')),
    ADD CONSTRAINT "users_status_check" CHECK ("status" IN ('active', 'suspended', 'closed')),
    ADD CONSTRAINT "users_failed_login_count_check" CHECK ("failed_login_count" >= 0);

ALTER TABLE "accounts"
    ADD CONSTRAINT "accounts_balance_check" CHECK ("balance" >= 0),
    ADD CONSTRAINT "accounts_daily_cap_check" CHECK ("daily_cap" > 0),
    ADD CONSTRAINT "accounts_status_check" CHECK ("status" IN ('active', 'frozen', 'closed'));

ALTER TABLE "pockets"
    ADD CONSTRAINT "pockets_target_amount_check" CHECK ("target_amount" > 0),
    ADD CONSTRAINT "pockets_balance_check" CHECK ("balance" >= 0),
    ADD CONSTRAINT "pockets_status_check" CHECK ("status" IN ('active', 'completed', 'closed'));

ALTER TABLE "transactions"
    ADD CONSTRAINT "transactions_type_check" CHECK ("type" IN ('cash_in', 'cash_out', 'transfer_out', 'transfer_in', 'pocket_deposit', 'pocket_withdraw', 'external_transfer_out')),
    ADD CONSTRAINT "transactions_amount_check" CHECK ("amount" > 0),
    ADD CONSTRAINT "transactions_balance_after_check" CHECK ("balance_after" >= 0),
    ADD CONSTRAINT "transactions_pocket_balance_after_check" CHECK ("pocket_balance_after" IS NULL OR "pocket_balance_after" >= 0),
    ADD CONSTRAINT "transactions_status_check" CHECK ("status" IN ('completed', 'failed', 'reversed')),
    ADD CONSTRAINT "transactions_counterparty_check" CHECK ("counterparty_account_id" IS NULL OR "account_id" <> "counterparty_account_id");

ALTER TABLE "spending_logs"
    ADD CONSTRAINT "spending_logs_total_spent_check" CHECK ("total_spent" >= 0);

ALTER TABLE "cash_requests"
    ADD CONSTRAINT "cash_requests_type_check" CHECK ("type" IN ('cash_in', 'cash_out')),
    ADD CONSTRAINT "cash_requests_amount_check" CHECK ("amount" > 0),
    ADD CONSTRAINT "cash_requests_status_check" CHECK ("status" IN ('pending', 'completed', 'rejected', 'expired', 'cancelled'));

ALTER TABLE "partner_banks"
    ADD CONSTRAINT "partner_banks_fee_check" CHECK ("fee" >= 0);

ALTER TABLE "external_transfers"
    ADD CONSTRAINT "external_transfers_fee_check" CHECK ("fee" >= 0),
    ADD CONSTRAINT "external_transfers_status_check" CHECK ("status" IN ('pending', 'completed', 'failed'));

ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_type_check" CHECK ("type" IN ('cap_reached', 'pocket_goal_hit', 'transfer_received', 'slip_processed'));
