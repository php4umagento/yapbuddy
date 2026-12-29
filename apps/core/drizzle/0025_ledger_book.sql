-- Named ledger books (water / spend / custom). User or buddy must pick which book to use.
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS ledger_entries_account_book_at_idx ON ledger_entries (account_id, book, at);
