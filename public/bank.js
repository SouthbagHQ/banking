let account;
const money = cents => '$' + (cents / 100).toFixed(2);
const bankTrack = (event, properties) => { try { window.palantir?.capture(event, properties); } catch {} };

function askTransactionPin() {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'Confirm banking action');
    dialog.innerHTML = '<form method="dialog"><h2>Southbag PIN</h2><p>Enter your one-digit PIN to authorize this action.</p><label>PIN <input type="password" name="pin" inputmode="numeric" pattern="[0-9]" maxlength="1" autocomplete="off" required autofocus></label><p><button value="cancel" formnovalidate>Cancel</button> <button value="confirm">Confirm</button></p></form>';
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      const field = dialog.querySelector('input');
      const pin = dialog.returnValue === 'confirm' && /^[0-9]$/.test(field.value) ? field.value : null;
      field.value = '';
      dialog.remove();
      resolve(pin);
    }, { once: true });
    dialog.showModal();
  });
}

async function request(path, options) {
  const response = await fetch(path, options);
  if (response.status === 401) {
    bankTrack('banking_session_expired', { path });
    return location.href = '/auth/login';
  }
  const data = await response.json();
  if (data.code === 'PIN_REQUIRED' && !options?.method) {
    location.href = '/auth/pin?next=' + encodeURIComponent(location.pathname + location.search);
    throw new Error('Southbag PIN required.');
  }
  if (!response.ok) {
    bankTrack('banking_api_error', { path, status: response.status, error: data.error || null });
    throw new Error(data.error || 'Southbag broke');
  }
  return data;
}

async function loadAccount() {
  account = await request('/api/account');
  document.getElementById('welcome').textContent = 'Welcome, ' + (account.user.name || account.user.email || 'customer');
  document.getElementById('balanceDisplay').textContent = 'Balance: ' + money(account.balance);
  const transactions = document.getElementById('transactions');
  if (!transactions) return;
  transactions.replaceChildren();
  (account.transactions.length ? account.transactions : [{ description: 'Suspiciously, nothing has happened yet.' }]).forEach(item => {
    const row = document.createElement('li');
    row.textContent = item.created_at
      ? new Date(item.created_at).toLocaleString() + ': ' + item.description + ' (' + money(item.amount) + ')'
      : item.description;
    transactions.appendChild(row);
  });
}

async function transact(amount, kind, description) {
  const pin = await askTransactionPin();
  if (pin === null) throw new Error('Transaction cancelled.');
  bankTrack('banking_transaction_submitted', { amount, kind, description });
  const data = await request('/api/account', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-southbag-pin': pin },
    body: JSON.stringify({ amount, kind, description }),
  });
  await loadAccount();
  return data.balance;
}

async function viewBalance() {
  bankTrack('banking_balance_viewed');
  await loadAccount();
  alert('Your balance: ' + money(account.balance));
}

async function transferMoney() {
  bankTrack('banking_transfer_clicked');
  const amount = Math.floor(Math.random() * 50000) + 1000;
  alert('Sent ' + money(amount) + ' to THE HACK FOUNDATION.\nNew balance: ' + money(await transact(-amount, 'transfer', 'Transfer to THE HACK FOUNDATION')));
}

async function takeOutLoan() {
  bankTrack('banking_loan_clicked');
  alert('We are taking your house.\nNew balance: ' + money(await transact(-999999, 'loan', 'Extremely unhelpful loan')));
}

async function freeMoney() {
  bankTrack('banking_free_money_clicked');
  const loss = Math.floor(Math.random() * 100000) + 50000;
  alert('No free money. New balance: ' + money(await transact(-loss, 'investment_loss', 'Lost on the stock market')));
}

function viewAllPasswords() { bankTrack('banking_view_passwords_clicked'); alert('Identity manages passwords. Southbag cannot see them. Tragic.'); }
function changeAnyPassword() { bankTrack('banking_change_password_clicked'); alert('No. Identity owns passwords now.'); }

async function stealFromAnyone() {
  bankTrack('banking_steal_clicked');
  const amount = Number(prompt('How much pretend money arrived? (in cents)'));
  if (Number.isSafeInteger(amount) && amount > 0)
    alert('Only your own account changed. New balance: ' + money(await transact(amount, 'deposit', 'Suspicious inbound transfer')));
}

const playMusicBtn = document.getElementById('playMusicBtn');
if (playMusicBtn) playMusicBtn.onclick = () => { bankTrack('banking_virus_audio_played'); new Audio('/virys.mp3').play(); };
loadAccount().catch(error => alert(error.message));
