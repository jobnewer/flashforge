import { useCallback, useState } from 'react';

/**
 * Boolean UI preference persisted in localStorage, e.g. a collapsed panel.
 * Storage failures are ignored so the preference still works for the session.
 */
export function useStoredFlag(key: string, defaultValue = false) {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? defaultValue : stored === '1';
    } catch {
      return defaultValue;
    }
  });

  const update = useCallback(
    (next: boolean) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, next ? '1' : '0');
      } catch {
        // storage unavailable: the choice still applies to this session
      }
    },
    [key],
  );

  return [value, update] as const;
}
