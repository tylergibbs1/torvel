/** The product was called Unbuilt until December 2026; settings saved then used this key prefix. */
const LEGACY_PREFIX = "unbuilt.";
const PREFIX = "torvel.";

type KeyedStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** Moves `unbuilt.*` keys to `torvel.*`, keeping any value already saved under the new key. */
export function moveLegacyKeys(storage: KeyedStorage): void {
  const legacy: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(LEGACY_PREFIX)) legacy.push(key);
  }
  for (const key of legacy) {
    const value = storage.getItem(key);
    const next = PREFIX + key.slice(LEGACY_PREFIX.length);
    if (value !== null && storage.getItem(next) === null) storage.setItem(next, value);
    storage.removeItem(key);
  }
}

// Runs on import, before any persisted store reads its key: main.tsx imports this first.
for (const area of ["localStorage", "sessionStorage"] as const) {
  try {
    moveLegacyKeys(globalThis[area]);
  } catch {
    // Storage can be missing or blocked (private windows, tests); there is then nothing to move.
  }
}
