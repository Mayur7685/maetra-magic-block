/**
 * Local subscription store — persists the subscriber's own subscription list
 * in localStorage. The backend cannot hold this data because of the blind_id
 * privacy model (no subscriber FK). The user's subscription list lives only
 * in their browser.
 */

export interface LocalSubscription {
  creatorId: string;
  creatorSolanaAddress: string;
  creatorUsername: string | null;
  creatorDisplayName: string | null;
  blindId: string;
  priceUsdc: string | null;   // micro-USDC string
  startedAt: string;          // ISO date
  expiresAt: string | null;   // ISO date
  txSig?: string;
}

const LS_KEY = "maetra_subscriptions";

function load(): LocalSubscription[] {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "[]");
  } catch {
    return [];
  }
}

function save(subs: LocalSubscription[]) {
  localStorage.setItem(LS_KEY, JSON.stringify(subs));
}

export function addLocalSubscription(sub: LocalSubscription) {
  const subs = load().filter((s) => s.creatorId !== sub.creatorId);
  subs.push(sub);
  save(subs);
}

export function removeLocalSubscription(creatorId: string) {
  save(load().filter((s) => s.creatorId !== creatorId));
}

export function getLocalSubscriptions(): LocalSubscription[] {
  return load().filter((s) => {
    if (!s.expiresAt) return true;
    return new Date(s.expiresAt) > new Date();
  });
}

export function getLocalSubscription(creatorId: string): LocalSubscription | null {
  return load().find((s) => s.creatorId === creatorId) ?? null;
}
