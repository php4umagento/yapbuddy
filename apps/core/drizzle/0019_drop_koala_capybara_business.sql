-- Remap removed catalog animals to cat (same lang/gender slug when possible).
-- If the target cat_* already exists for that account, drop the obsolete buddy instead.

-- 0) Clear memory for buddies we are about to delete (no ON DELETE CASCADE).
DELETE FROM memory_turns
WHERE buddy_id IN (
  SELECT doomed.id
  FROM buddies AS doomed
  WHERE (
      doomed.animal IN ('koala', 'capybara', 'business')
      OR doomed.character_id LIKE 'koala_%'
      OR doomed.character_id LIKE 'capybara_%'
      OR doomed.character_id LIKE 'business_%'
    )
    AND EXISTS (
      SELECT 1
      FROM buddies AS keep
      WHERE keep.account_id = doomed.account_id
        AND keep.character_id = regexp_replace(doomed.character_id, '^(koala|capybara|business)_', 'cat_')
        AND keep.id <> doomed.id
    )
);

-- 1) Delete obsolete rows that would collide with an existing cat_* buddy.
DELETE FROM buddies AS doomed
WHERE (
    doomed.animal IN ('koala', 'capybara', 'business')
    OR doomed.character_id LIKE 'koala_%'
    OR doomed.character_id LIKE 'capybara_%'
    OR doomed.character_id LIKE 'business_%'
  )
  AND EXISTS (
    SELECT 1
    FROM buddies AS keep
    WHERE keep.account_id = doomed.account_id
      AND keep.character_id = regexp_replace(doomed.character_id, '^(koala|capybara|business)_', 'cat_')
      AND keep.id <> doomed.id
  );

-- 2) Remap remaining obsolete rows to cat_*.
UPDATE buddies
SET
  animal = 'cat',
  character_id = regexp_replace(character_id, '^(koala|capybara|business)_', 'cat_'),
  display_name = CASE
    WHEN gender = 'female' AND speaking_language LIKE 'ja%' THEN 'バディ'
    WHEN gender = 'female' AND speaking_language LIKE 'hi%' THEN 'बडी'
    ELSE 'Buddy'
  END
WHERE animal IN ('koala', 'capybara', 'business')
   OR character_id LIKE 'koala_%'
   OR character_id LIKE 'capybara_%'
   OR character_id LIKE 'business_%';
