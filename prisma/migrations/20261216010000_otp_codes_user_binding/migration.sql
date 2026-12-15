-- Additive migration to bind cash_out OTP records and verification tokens to users.id

ALTER TABLE "otp_codes"
    ADD COLUMN "user_id" UUID;

ALTER TABLE "otp_codes"
    ADD CONSTRAINT "otp_codes_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "otp_codes_user_id_idx"
    ON "otp_codes"("user_id");
