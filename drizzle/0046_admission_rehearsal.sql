CREATE SCHEMA admission_rehearsal;
--> statement-breakpoint
CREATE TABLE admission_rehearsal.operators (
  operator_id uuid PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE admission_rehearsal.attendees (
  id uuid NOT NULL,
  event_slug text NOT NULL,
  name text NOT NULL,
  search_name text NOT NULL,
  document_hash text,
  document_last_four text,
  registration_qr_hash text,
  accreditation_qr_hash text,
  present_at timestamptz,
  present_by uuid,
  PRIMARY KEY (event_slug, id),
  CHECK ((present_at IS NULL) = (present_by IS NULL))
);
--> statement-breakpoint
CREATE INDEX admission_rehearsal_document_idx ON admission_rehearsal.attendees (event_slug, document_hash);
--> statement-breakpoint
CREATE INDEX admission_rehearsal_registration_qr_idx ON admission_rehearsal.attendees (event_slug, registration_qr_hash);
--> statement-breakpoint
CREATE INDEX admission_rehearsal_accreditation_qr_idx ON admission_rehearsal.attendees (event_slug, accreditation_qr_hash);
