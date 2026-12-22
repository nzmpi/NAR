ALTER TABLE "withdrawal_allocations" ADD COLUMN "cap_base_usd" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "withdrawal_allocations" ADD COLUMN "cap_used_usd" numeric(78, 0);