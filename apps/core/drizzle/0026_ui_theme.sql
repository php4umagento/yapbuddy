-- Stick UI layout + wallpaper prefs (per buddy).
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS ui_theme text NOT NULL DEFAULT 'classic';
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS ui_bg text NOT NULL DEFAULT 'black';
