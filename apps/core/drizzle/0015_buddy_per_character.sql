-- One conversation (buddy row + memory_turns) per catalog character per account.
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS character_id text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS active_buddy_id text;

UPDATE buddies SET character_id = animal || '_en_gb_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language IN ('en', 'en-GB');
UPDATE buddies SET character_id = animal || '_en_us_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'en-US';
UPDATE buddies SET character_id = animal || '_en_ca_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'en-CA';
UPDATE buddies SET character_id = animal || '_pl_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'pl';
UPDATE buddies SET character_id = animal || '_fr_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'fr';
UPDATE buddies SET character_id = animal || '_fr_ca_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'fr-CA';
UPDATE buddies SET character_id = animal || '_es_mx_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'es-MX';
UPDATE buddies SET character_id = animal || '_ja_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'ja';
UPDATE buddies SET character_id = animal || '_zh_cn_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'zh-CN';
UPDATE buddies SET character_id = animal || '_hi_' || coalesce(nullif(gender, ''), 'male')
  WHERE speaking_language = 'hi';
UPDATE buddies SET character_id = animal || '_en_gb_' || coalesce(nullif(gender, ''), 'male')
  WHERE character_id IS NULL OR character_id = '';

UPDATE accounts a
SET active_buddy_id = b.id
FROM buddies b
WHERE b.account_id = a.id
  AND (a.active_buddy_id IS NULL OR a.active_buddy_id = '');

CREATE UNIQUE INDEX IF NOT EXISTS buddies_account_character_idx
  ON buddies (account_id, character_id);
