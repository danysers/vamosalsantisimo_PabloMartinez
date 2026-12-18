-- Preserve old PDFs and remote IDs; the new module starts with an empty history.
ALTER TABLE workshop_certificates ADD COLUMN archived_at timestamptz;
--> statement-breakpoint
ALTER TABLE workshop_certificates ADD COLUMN storage_provider text NOT NULL DEFAULT 'google_drive' CHECK(storage_provider IN ('google_drive','onedrive'));
--> statement-breakpoint
ALTER TABLE workshop_certificates ADD COLUMN storage_file_id text;
--> statement-breakpoint
ALTER TABLE workshop_certificates ADD COLUMN storage_folder_id text;
--> statement-breakpoint
ALTER TABLE workshop_certificates ADD COLUMN storage_url text;
--> statement-breakpoint
UPDATE workshop_certificates SET archived_at=now(),lease_token=NULL,lease_until=NULL WHERE archived_at IS NULL AND event_id IN (SELECT id FROM events WHERE slug='formacion-catolica-2026');
--> statement-breakpoint
ALTER TABLE workshop_certificates ALTER COLUMN storage_provider SET DEFAULT 'onedrive';
--> statement-breakpoint
ALTER TABLE workshop_certificates DROP CONSTRAINT workshop_certificates_event_id_registration_id_key;
--> statement-breakpoint
CREATE UNIQUE INDEX workshop_certificates_current_registration_idx ON workshop_certificates(event_id,registration_id) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX workshop_certificates_storage_file_idx ON workshop_certificates(storage_folder_id,storage_file_id) WHERE storage_file_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE certificate_storage_tokens(
 provider text PRIMARY KEY CHECK(provider='onedrive'),
 client_id text NOT NULL,
 refresh_ciphertext text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
