-- First-run onboarding: name → city → likes (skippable).
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS onboarding_status text NOT NULL DEFAULT 'needed';

-- Existing accounts already chatting — don't force the quiz.
UPDATE buddies SET onboarding_status = 'done'
  WHERE onboarding_status = 'needed';
