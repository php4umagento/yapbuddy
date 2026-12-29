-- Legacy English → British English (historical default voices).
UPDATE buddies SET speaking_language = 'en-GB' WHERE speaking_language = 'en' OR speaking_language = '';
UPDATE buddies SET speaking_language = 'en-GB'
  WHERE speaking_language NOT IN ('en-GB', 'en-US', 'pl', 'fr');

UPDATE waitlist_signups SET locale = 'en' WHERE locale IS NULL OR locale = '';
UPDATE waitlist_signups SET locale = 'en' WHERE locale NOT IN ('en', 'pl', 'fr');
