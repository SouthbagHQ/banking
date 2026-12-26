import { IDENTITY_ORIGIN } from './identity.js';

export const pinCookie = 'southbag_banking_unlocked';
export const pinPattern = /^[0-9]$/;
export const isPin = pin => typeof pin === 'string' && pin.length === 1 && pinPattern.test(pin);
const encoder = new TextEncoder();
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = token => Uint8Array.from(atob(token.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const key = secret => crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const binding = user => encoder.encode(JSON.stringify(['banking-web-pin-v1', user.id, user.tokenHash]));

export async function signWebUnlock(env, user) {
  return encode(new Uint8Array(await crypto.subtle.sign('HMAC', await key(env.IDENTITY_INTERNAL_SECRET), binding(user))));
}

export async function hasWebUnlock(env, user, token) {
  if (!env.IDENTITY_INTERNAL_SECRET || !user?.tokenHash || !/^[A-Za-z0-9_-]{43}$/.test(token || '')) return false;
  return crypto.subtle.verify('HMAC', await key(env.IDENTITY_INTERNAL_SECRET), decode(token), binding(user));
}

export async function identityPin(env, userId, pin, fetcher = fetch) {
  if (!env.IDENTITY_INTERNAL_SECRET) return 'unavailable';
  try {
    const response = await fetcher((env.IDENTITY_ORIGIN || IDENTITY_ORIGIN) + '/api/internal/banking-pin', {
      method: 'POST', headers: { authorization: `Bearer ${env.IDENTITY_INTERNAL_SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({ userId, pin }),
    });
    if (response.status === 423) return 'frozen';
    if (!response.ok) return 'unavailable';
    const reply = await response.json();
    return ['verified', 'required', 'setup', 'invalid', 'locked'].includes(reply?.status) ? reply.status : 'unavailable';
  } catch { return 'unavailable'; }
}
