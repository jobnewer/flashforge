import { useMemo } from 'react';
import { useSession } from '@/contexts/SessionContext';
import { projectStore } from '@/lib/store';

/**
 * Project storage bound to the current auth state.
 * `ready` is false while the login state is still being resolved; wait for it before reading,
 * otherwise a signed-in user would briefly be served the guest workspace.
 */
export function useProjectStore() {
  const { user, loading } = useSession();
  const signedIn = Boolean(user);
  const store = useMemo(() => projectStore(signedIn), [signedIn]);

  return {
    store,
    ready: !loading,
    signedIn,
    scopeKey: loading ? 'loading' : (user?.id ?? 'guest'),
  };
}
