-- Japanese, Simplified Chinese, Hindi speaking languages.
UPDATE buddies SET speaking_language = 'en-GB'
  WHERE speaking_language NOT IN (
    'en-GB', 'en-US', 'en-CA', 'pl', 'fr', 'fr-CA', 'es-MX', 'ja', 'zh-CN', 'hi'
  );
