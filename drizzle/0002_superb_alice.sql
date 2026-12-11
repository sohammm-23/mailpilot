CREATE TYPE "public"."workflow_run_status" AS ENUM('running', 'completed', 'stopped', 'waiting_approval', 'failed');--> statement-breakpoint
CREATE TABLE "workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"automation_id" uuid NOT NULL,
	"automation_version" integer NOT NULL,
	"trigger_type" text NOT NULL,
	"event_id" text NOT NULL,
	"event" jsonb NOT NULL,
	"mode" "automation_mode" NOT NULL,
	"status" "workflow_run_status" DEFAULT 'running' NOT NULL,
	"next_step" integer DEFAULT 0 NOT NULL,
	"step_outputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "action_log" ALTER COLUMN "gmail_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "action_log" ADD COLUMN "workflow_run_id" uuid;--> statement-breakpoint
ALTER TABLE "action_log" ADD COLUMN "step_id" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "trigger_type" text;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_automation_event_uq" ON "workflow_runs" USING btree ("automation_id","event_id");--> statement-breakpoint
CREATE INDEX "workflow_runs_user_created_idx" ON "workflow_runs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "workflow_runs_status_idx" ON "workflow_runs" USING btree ("user_id","status");--> statement-breakpoint
ALTER TABLE "action_log" ADD CONSTRAINT "action_log_workflow_run_id_workflow_runs_id_fk" FOREIGN KEY ("workflow_run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automations_trigger_idx" ON "automations" USING btree ("user_id","trigger_type","enabled");