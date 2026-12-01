// Test hook (ARCHITECTURE.md section 2): "?scenario=<name>" makes the console send X-Scenario on each API call.
// Only the stand-ins act on it. "?scenario=" clears it. The value stays for the browser tab.
// Same key as classic, so the hook works the same in both versions.
const KEY = 'care.scenario';

export function initScenario(search = window.location.search): string {
  const params = new URLSearchParams(search);
  try {
    if (params.has('scenario')) {
      const s = (params.get('scenario') || '').trim();
      if (s) sessionStorage.setItem(KEY, s);
      else sessionStorage.removeItem(KEY);
    }
    return sessionStorage.getItem(KEY) || '';
  } catch {
    return params.get('scenario') || '';
  }
}
