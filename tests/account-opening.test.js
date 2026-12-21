import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBankAccount, settleOpeningFee } from '../account-opening.js';
import { readFileSync } from 'node:fs';
function setup() {
  const sql = new DatabaseSync(':memory:');
  for (const file of ['0001_initial.sql', '0002_economy.sql', '0010_onboarding_fee.sql']) sql.exec(readFileSync(new URL('../migrations/'+file, import.meta.url), 'utf8'));
  const db = {
    prepare(query) { return { bind(...args) { return () => ({ meta: sql.prepare(query).run(...args) }); } }; },
    async batch(stmts) {
      sql.exec('BEGIN');
      try { const result = stmts.map(s => s()); sql.exec('COMMIT'); return result; }
      catch (e) { sql.exec('ROLLBACK'); throw e; }
    },
  };
  const open = (userId, onboardingFee = true, frozen = false) => createBankAccount(db, {
    userId, onboardingFee, frozen, at: 100, accountNumber: `TEST-${userId}`,
    profileStatement: db.prepare('INSERT OR IGNORE INTO users (id,created_at,updated_at) VALUES (?, ?, ?)').bind(userId, 100, 100),
  });
  return {sql, db, open};
}
test('eligible account opens negative with one ledger fee even on duplicate creation', async () => {
  const {sql,open} = setup();
  assert.deepEqual(await Promise.all([open('new'),open('new')]), [true,false]);
  assert.equal(sql.prepare('SELECT balance FROM accounts').get().balance, -100);
  const ledger = sql.prepare('SELECT amount, description FROM transactions').all();
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].amount, -100);
  assert.equal(ledger[0].description, 'Southbag account onboarding fee');
});
test('grandfathered and existing frozen accounts do not get debited', async () => {
  const {sql,open} = setup();
  assert.equal(await open('old',false), true);
  sql.exec("UPDATE accounts SET balance=123, status='frozen'");
  assert.equal(await open('old',true), false);
  const row = sql.prepare('SELECT balance,status FROM accounts').get();
  assert.equal(row.balance,123);
  assert.equal(row.status,'frozen');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM transactions').get().n,0);
});
test('fee insert failure rolls back account and profile creation', async () => {
  const {sql,open}=setup();
  sql.exec("CREATE TRIGGER fail_fee BEFORE INSERT ON transactions BEGIN SELECT RAISE(ABORT,'ledger failed'); END;");
  await assert.rejects(open('new'), /ledger failed/);
  for (const table of ['accounts','users','transactions']) assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,0);
});

test('an approved freeze charge can open an eligible account without billing onboarding while frozen', async () => {
  const {sql,db,open} = setup();
  assert.equal(await open('fresh-frozen',true,true), true);
  assert.deepEqual(Object.values(sql.prepare('SELECT status,balance,onboarding_fee_pending FROM accounts').get()), ['frozen',0,1]);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM transactions').get().n,0);
  assert.equal(await settleOpeningFee(db, 'fresh-frozen', 200), true);
  assert.equal(await settleOpeningFee(db, 'fresh-frozen', 300), false);
  assert.deepEqual(Object.values(sql.prepare('SELECT status,balance,onboarding_fee_pending FROM accounts').get()), ['active',-100,0]);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM transactions').get().n,1);
});
