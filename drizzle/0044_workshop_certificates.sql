CREATE TABLE workshop_certificates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL REFERENCES events(id),
 registration_id uuid REFERENCES registrations(id),
 kind text NOT NULL CHECK (kind IN ('registration','manual')),
 recipient_name text NOT NULL CHECK (char_length(recipient_name) BETWEEN 2 AND 240),
 template_version text NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','working','ready','failed')),
 pdf_base64 text CHECK (length(pdf_base64) <= 14000000),
 drive_file_id text UNIQUE,
 drive_folder_id text,
 drive_url text,
 error_code text,
 lease_token uuid,
 lease_until timestamptz,
 created_by uuid NOT NULL REFERENCES admin_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((kind='registration' AND registration_id IS NOT NULL) OR (kind='manual' AND registration_id IS NULL)),
 UNIQUE(event_id,registration_id)
);
--> statement-breakpoint
CREATE INDEX workshop_certificates_queue_idx ON workshop_certificates(status,lease_until,created_at);
