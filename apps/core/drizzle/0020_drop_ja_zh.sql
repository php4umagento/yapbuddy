-- Retire Japanese / Chinese speaking tracks → British English catalog (en_gb).
-- If the target already exists for that account, drop the obsolete buddy instead.

DELETE FROM memory_turns
WHERE buddy_id IN (
  SELECT doomed.id
  FROM buddies AS doomed
  WHERE (
      doomed.speaking_language IN ('ja', 'zh-CN', 'zh', 'ja-JP')
      OR doomed.character_id LIKE '%_ja_%'
      OR doomed.character_id LIKE '%_zh_cn_%'
    )
    AND EXISTS (
      SELECT 1
      FROM buddies AS keep
      WHERE keep.account_id = doomed.account_id
        AND keep.character_id = regexp_replace(
          regexp_replace(doomed.character_id, '_ja_', '_en_gb_'),
          '_zh_cn_',
          '_en_gb_'
        )
        AND keep.id <> doomed.id
    )
);

DELETE FROM buddies AS doomed
WHERE (
    doomed.speaking_language IN ('ja', 'zh-CN', 'zh', 'ja-JP')
    OR doomed.character_id LIKE '%_ja_%'
    OR doomed.character_id LIKE '%_zh_cn_%'
  )
  AND EXISTS (
    SELECT 1
    FROM buddies AS keep
    WHERE keep.account_id = doomed.account_id
      AND keep.character_id = regexp_replace(
        regexp_replace(doomed.character_id, '_ja_', '_en_gb_'),
        '_zh_cn_',
        '_en_gb_'
      )
      AND keep.id <> doomed.id
  );

UPDATE buddies
SET
  speaking_language = 'en-GB',
  character_id = regexp_replace(
    regexp_replace(character_id, '_ja_', '_en_gb_'),
    '_zh_cn_',
    '_en_gb_'
  ),
  display_name = CASE
    WHEN animal = 'fox' THEN 'Fox'
    WHEN animal = 'dog' THEN 'Dog'
    WHEN animal = 'panda' THEN 'Panda'
    WHEN animal = 'caveman' THEN 'Ug'
    ELSE 'Buddy'
  END
WHERE speaking_language IN ('ja', 'zh-CN', 'zh', 'ja-JP')
   OR character_id LIKE '%_ja_%'
   OR character_id LIKE '%_zh_cn_%';
