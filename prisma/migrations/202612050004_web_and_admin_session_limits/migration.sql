BEGIN;

UPDATE "StaffSession"
SET "expiresAt" = "credentialAt" + INTERVAL '30 minutes'
WHERE "authMethod" = 'email-password'
  AND "expiresAt" > "credentialAt" + INTERVAL '30 minutes';

UPDATE "session" AS s
SET "expiresAt" = staff."expiresAt"
FROM "StaffSession" AS staff
WHERE staff."sessionId" = s.id
  AND staff."authMethod" = 'email-password'
  AND s."expiresAt" > staff."expiresAt";

UPDATE "session"
SET "expiresAt" = "createdAt" + INTERVAL '1 hour'
WHERE "telegramAuthSource" = 'TELEGRAM_OIDC'
  AND "expiresAt" > "createdAt" + INTERVAL '1 hour';

CREATE OR REPLACE FUNCTION public.lowwin_cap_session_expiry() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE staff_expiry timestamp;
BEGIN
  IF NEW."telegramAuthSource" = 'TELEGRAM_OIDC' THEN
    NEW."expiresAt" := LEAST(NEW."expiresAt", NEW."createdAt" + INTERVAL '1 hour');
  ELSIF TG_OP = 'UPDATE' AND NEW."expiresAt" > OLD."expiresAt" THEN
    SELECT LEAST(staff."expiresAt", staff."credentialAt" + INTERVAL '30 minutes')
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

COMMIT;
