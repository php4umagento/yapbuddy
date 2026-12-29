-- Rename legacy tone "annoying" → "grumpy" (clingy nag → dry loyal grump).
UPDATE buddies SET tone = 'grumpy' WHERE tone = 'annoying';
