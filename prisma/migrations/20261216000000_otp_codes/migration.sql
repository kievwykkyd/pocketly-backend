-- Additive migration for database-backed OTP verification across register, forgot_mpin, and cash_out

CREATE TABLE "otp_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "phone_number" VARCHAR(15) NOT NULL,
    "code_hash" VARCHAR(255) NOT NULL,
    "purpose" VARCHAR(20) NOT NULL,
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "max_attempts" SMALLINT NOT NULL DEFAULT 5,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "otp_codes_phone_number_purpose_created_at_idx"
    ON "otp_codes"("phone_number", "purpose", "created_at" DESC);

CREATE INDEX "otp_codes_expires_at_idx"
    ON "otp_codes"("expires_at");

ALTER TABLE "otp_codes"
    ADD CONSTRAINT "otp_codes_purpose_check"
    CHECK ("purpose" IN ('register', 'forgot_mpin', 'cash_out'));

ALTER TABLE "otp_codes"
    ADD CONSTRAINT "otp_codes_attempts_check"
    CHECK ("attempts" >= 0 AND "max_attempts" > 0);
