-- Mexican Spanish speaking language.
-- No-op for already-valid rows; keeps allowlist aligned with protocol SPEAKING_LANGS.
UPDATE buddies SET speaking_language = 'en-GB'
  WHERE speaking_language NOT IN ('en-GB', 'en-US', 'pl', 'fr', 'es-MX');
