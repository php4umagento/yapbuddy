-- NULL follows the account's shared Buddy. Independent Sticks never set this.
ALTER TABLE accounts ADD COLUMN billing_locale text
  CHECK (billing_locale IN ('en','pl','es','fr','hi'));
