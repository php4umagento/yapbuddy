-- Personal ledger (water / calories / spend / custom). Rolling 30-day wipe — not memory.
CREATE TABLE IF NOT EXISTS ledger_entries (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  book text NOT NULL DEFAULT 'default',
  kind text NOT NULL,
  label text NOT NULL DEFAULT '',
  amount double precision,
  unit text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ledger_entries_account_at_idx ON ledger_entries (account_id, at);
CREATE INDEX IF NOT EXISTS ledger_entries_account_kind_at_idx ON ledger_entries (account_id, kind, at);
CREATE INDEX IF NOT EXISTS ledger_entries_account_book_at_idx ON ledger_entries (account_id, book, at);
