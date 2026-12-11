DROP INDEX "google_accounts_user_id_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "google_accounts_user_id_uq" ON "google_accounts" USING btree ("user_id");