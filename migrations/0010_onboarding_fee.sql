-- Only eligible accounts opened for an authorized frozen-account fee can be pending.
-- This default does not mark pre-existing accounts as owing a fee.
ALTER TABLE accounts ADD COLUMN onboarding_fee_pending INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_fee_pending IN (0, 1));

-- No launch row by default. Activate after both services are verified live.
CREATE TABLE onboarding_fee_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  launch_utc TEXT NOT NULL
);
