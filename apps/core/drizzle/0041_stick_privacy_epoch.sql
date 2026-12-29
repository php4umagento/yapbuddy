-- A connection or delayed HTTP request from before shared -> private -> shared
-- must not become valid again just because the final mode matches.
ALTER TABLE clients ADD COLUMN privacy_epoch integer NOT NULL DEFAULT 0;

CREATE FUNCTION rotate_stick_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.kind = 'stick' AND (OLD.device_token_hash IS DISTINCT FROM NEW.device_token_hash
    OR OLD.account_id IS DISTINCT FROM NEW.account_id OR OLD.status IS DISTINCT FROM NEW.status) THEN
    NEW.privacy_epoch := OLD.privacy_epoch + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rotate_stick_epoch_before_change
BEFORE UPDATE OF device_token_hash, account_id, status ON clients
FOR EACH ROW EXECUTE FUNCTION rotate_stick_epoch();

-- NOTIFY is published only after commit. No token, mode or conversation data.
CREATE FUNCTION invalidate_stick_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM device_intents WHERE client_id = NEW.id;
  PERFORM pg_notify('stick_invalidated', json_build_array(NEW.id, NEW.privacy_epoch, NEW.status = 'revoked')::text);
  RETURN NEW;
END;
$$;
CREATE TRIGGER invalidate_stick_sessions_after_change AFTER UPDATE ON clients
FOR EACH ROW WHEN (OLD.privacy_epoch IS DISTINCT FROM NEW.privacy_epoch)
EXECUTE FUNCTION invalidate_stick_sessions();
