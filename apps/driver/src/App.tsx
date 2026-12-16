import { useCallback, useEffect, useState } from 'react';
import { setUnauthorizedHandler, tokenStore } from './lib/api';
import { clearAnalyticsUser } from './lib/analytics';
import { clearPending } from './lib/pending';
import { Login } from './screens/Login';
import { Shift } from './screens/Shift';

export function App() {
  const [token, setToken] = useState(tokenStore.get());

  const logout = useCallback(() => {
    tokenStore.clear();
    clearPending();
    clearAnalyticsUser();
    setToken(null);
  }, []);
  useEffect(() => setUnauthorizedHandler(logout), [logout]);

  if (!token) {
    return (
      <Login
        onLogin={(t) => {
          tokenStore.set(t);
          setToken(t);
        }}
      />
    );
  }
  return <Shift token={token} onLogout={logout} />;
}
