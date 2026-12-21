export const ONBOARDING_FEE_CENTS = 100;
export const ONBOARDING_FEE_DESCRIPTION = 'Southbag account onboarding fee';
const LEGACY_OPENING_BALANCE_CENTS = 1000000;

/** Open once. Only the transaction that inserts the account can post its opening fee. */
export async function createBankAccount(db, { userId, profileStatement, accountNumber, at, onboardingFee, frozen = false }) {
  if (typeof onboardingFee !== 'boolean') throw new TypeError('Missing explicit onboarding fee eligibility');
  const account = db.prepare(`INSERT INTO accounts
    (user_id, balance, updated_at, account_number, status, inventory, onboarding_fee_pending)
    VALUES (?, ?, ?, ?, ?, '[]', ?) ON CONFLICT(user_id) DO NOTHING`)
    .bind(userId, onboardingFee ? (frozen ? 0 : -ONBOARDING_FEE_CENTS) : LEGACY_OPENING_BALANCE_CENTS, at, accountNumber, frozen ? 'frozen' : 'active', Number(onboardingFee && frozen));
  const statements = [profileStatement, account];
  if (onboardingFee && !frozen) {
    // changes() is the immediately preceding account INSERT on the same D1 batch connection.
    // A retry/race that finds an account does not write any fee or change its balance.
    statements.push(db.prepare(`INSERT INTO transactions (user_id, amount, kind, description, created_at)
      SELECT ?, ?, 'subscription', ?, ? WHERE changes() = 1`)
      .bind(userId, -ONBOARDING_FEE_CENTS, ONBOARDING_FEE_DESCRIPTION, at));
  }
  const results = await db.batch(statements);
  return Number(results[1].meta.changes) === 1;
}

/** The existing authenticated Identity status mirror calls this only when a freeze lifts. */
export async function settleOpeningFee(db, userId, at) {
  const result = await db.batch([
    db.prepare(`UPDATE accounts SET balance = balance - ?, status = 'active', updated_at = ?, onboarding_fee_pending = 0
      WHERE user_id = ? AND onboarding_fee_pending = 1`).bind(ONBOARDING_FEE_CENTS, at, userId),
    db.prepare(`INSERT INTO transactions (user_id, amount, kind, description, created_at)
      SELECT ?, ?, 'subscription', ?, ? WHERE changes() = 1`).bind(userId, -ONBOARDING_FEE_CENTS, ONBOARDING_FEE_DESCRIPTION, at),
  ]);
  return Number(result[0].meta.changes) === 1;
}
