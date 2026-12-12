BEGIN;

ALTER TABLE "ManagedMedia"
 DROP CONSTRAINT "ManagedMedia_purpose_check",
 DROP CONSTRAINT "ManagedMedia_mime_check",
 DROP CONSTRAINT "ManagedMedia_bytes_check";

ALTER TABLE "ManagedMedia"
 ADD CONSTRAINT "ManagedMedia_purpose_check" CHECK (purpose IN ('CATALOG','WINNER_PHOTO','WINNER_BANNER','TUTORIAL_VIDEO')),
 ADD CONSTRAINT "ManagedMedia_mime_check" CHECK (
  (purpose IN ('CATALOG','WINNER_PHOTO') AND mime='image/png')
  OR (purpose='WINNER_BANNER' AND mime='image/webp')
  OR (purpose='TUTORIAL_VIDEO' AND mime='video/mp4')
 ),
 ADD CONSTRAINT "ManagedMedia_bytes_check" CHECK (
  octet_length(bytes) BETWEEN 1 AND CASE WHEN purpose='TUTORIAL_VIDEO' THEN 8388608 ELSE 2097152 END
 );

COMMIT;
