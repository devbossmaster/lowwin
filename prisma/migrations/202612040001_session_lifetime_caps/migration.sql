BEGIN;

-- Apply the shorter lifetimes to sessions issued before the new application code.
UPDATE "StaffSession"
SET "expiresAt" = "credentialAt" + INTERVAL '1 hour'
WHERE "authMethod" = 'email-password'
  AND "expiresAt" > "credentialAt" + INTERVAL '1 hour';

UPDATE "session" AS s
SET "expiresAt" = staff."expiresAt"
FROM "StaffSession" AS staff
WHERE staff."sessionId" = s.id
  AND staff."authMethod" = 'email-password'
  AND s."expiresAt" > staff."expiresAt";

UPDATE "session"
SET "expiresAt" = "createdAt" + INTERVAL '24 hours'
WHERE "telegramAuthSource" = 'TELEGRAM_OIDC'
  AND "expiresAt" > "createdAt" + INTERVAL '24 hours';

-- Better Auth shares its rolling refresh configuration with the Mini App.
-- Enforce the absolute deadlines at the session row any caller reads.
CREATE FUNCTION public.lowwin_cap_session_expiry() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE staff_expiry timestamp;
BEGIN
  IF NEW."telegramAuthSource" = 'TELEGRAM_OIDC' THEN
    NEW."expiresAt" := LEAST(NEW."expiresAt", NEW."createdAt" + INTERVAL '24 hours');
  ELSIF TG_OP = 'UPDATE' AND NEW."expiresAt" > OLD."expiresAt" THEN
    SELECT LEAST(staff."expiresAt", staff."credentialAt" + INTERVAL '1 hour')
    INTO staff_expiry
    FROM public."StaffSession" AS staff
    WHERE staff."sessionId" = NEW.id AND staff."authMethod" = 'email-password';
    IF FOUND THEN
      NEW."expiresAt" := LEAST(NEW."expiresAt", staff_expiry);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER lowwin_cap_session_expiry
BEFORE INSERT OR UPDATE OF "expiresAt", "telegramAuthSource", "createdAt" ON "session"
FOR EACH ROW EXECUTE FUNCTION public.lowwin_cap_session_expiry();

COMMIT;
