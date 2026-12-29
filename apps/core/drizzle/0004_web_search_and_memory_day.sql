-- Per-buddy web search preference (Serper still required globally).
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS web_search_enabled boolean NOT NULL DEFAULT true;
-- UTC YYYY-MM-DD of last memory brief compaction (soft daily boundary).
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS memory_brief_day text NOT NULL DEFAULT '';
