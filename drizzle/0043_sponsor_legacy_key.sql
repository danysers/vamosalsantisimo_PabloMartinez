ALTER TABLE "workshop_sponsors" ADD COLUMN "legacy_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "workshop_sponsors_event_legacy_unique" ON "workshop_sponsors" ("event_id", "legacy_key");
