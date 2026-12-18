import { put } from './store.mjs';

const DAY = 86_400_000;

// The counter and protected write must commit together. Concurrent requests
// cannot spend the same slot, and rolled-back writes consume no quota.
export async function dailySlot(store, pk, purpose, now, ceiling) {
  const day = Math.floor(now / DAY);
  const sk = 'quota#' + purpose + '#' + day;
  const current = await store.get(pk, sk);
  if ((current?.count ?? 0) >= ceiling) return null;
  return put({ pk, sk, rev: (current?.rev ?? 0) + 1, count: (current?.count ?? 0) + 1,
    expires: (day + 2) * 86_400 }, current?.rev ?? null);
}
