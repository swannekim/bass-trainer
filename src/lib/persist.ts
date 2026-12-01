/**
 * Best-effort local storage for practice settings. Storage is unavailable in
 * some hosts (it throws in the in-chat preview), so every access is guarded
 * and the app simply keeps settings in memory there.
 */

export function loadJSON(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function saveJSON(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // not available here — settings stay in memory
  }
}
