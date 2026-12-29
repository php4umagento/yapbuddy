ALTER TABLE device_profiles ADD COLUMN time_zone text NOT NULL DEFAULT 'UTC';

CREATE TABLE private_alerts (
  id text PRIMARY KEY,
  profile_id text NOT NULL REFERENCES device_profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('alarm','reminder')),
  note text NOT NULL DEFAULT '',
  due_at timestamptz NOT NULL,
  announced_at timestamptz,
  next_attempt_at timestamptz NOT NULL
);
CREATE INDEX private_alerts_due ON private_alerts(next_attempt_at) WHERE announced_at IS NULL;
CREATE INDEX private_alerts_device ON private_alerts(profile_id, due_at);

-- A token rotation changes the private profile ID. Never transfer the old
-- user's alerts to the new pairing, even on the same physical Stick.
CREATE FUNCTION erase_repaired_alerts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM private_alerts WHERE profile_id = OLD.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER erase_repaired_alerts_before_rotation BEFORE UPDATE OF id ON device_profiles
FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id) EXECUTE FUNCTION erase_repaired_alerts();
CREATE INDEX private_alerts_expiry ON private_alerts(due_at);
