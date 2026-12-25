-- When set, a published board shows a countdown and refuses claims until this moment.
ALTER TABLE boards ADD COLUMN opens_at timestamptz;
