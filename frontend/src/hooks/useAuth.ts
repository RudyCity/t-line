import React, { useState, useEffect, useCallback, useRef } from 'react';
import { wsManager } from '../services/websocket';
import { getRuntimeSearchParams } from '../utils/runtimeQuery';
import { logFetchError } from '../utils/network';
import { getAuthToken, setAuthToken, clearAuthToken } from '../utils/tokenStorage';

function isLoopbackOrTauriOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window as any).__TAURI__ || (window as any).electron) return true;
  const host = window.location.hostname;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    window.location.protocol === 'tauri:'
  );
}

async function resolveTauriAppInfo(): Promise<{ origin: string; token: string | null } | null> {
  if (!(window as any).__TAURI__?.core?.invoke) return null;
  try {
    const appUrl: string = await (window as any).__TAURI__.core.invoke('get_app_url');
    if (!appUrl) return null;
    const urlObj =
      appUrl.startsWith('http://') || appUrl.startsWith('https://')
        ? new URL(appUrl)
        : new URL(appUrl, window.location.origin);
    return {
      origin: urlObj.origin,
      token: urlObj.searchParams.get('token'),
    };
  } catch (e) {
    console.warn('Could not retrieve app url from Tauri:', e);
    return null;
  }
}

export function useAuth() {
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');
  const [authCheckError, setAuthCheckError] = useState<string | null>(null);
  const [password, setPassword] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [isLocalDesktop, setIsLocalDesktop] = useState<boolean>(false);
  const [masterPasswordConfigured, setMasterPasswordConfigured] = useState<boolean>(false);
  const isLocalDesktopRef = useRef<boolean>(false);
  const retryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const checkAuth = useCallback(async () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    try {
      const urlParams = getRuntimeSearchParams();
      let urlToken = urlParams.get('token');
      if (urlToken) {
        setAuthToken(urlToken);
        wsManager.setToken(urlToken);
      }

      // If running inside Tauri, acquire the local token (and backend origin if still on tauri.localhost)
      let tauriOrigin: string | null = null;
      if ((window as any).__TAURI__?.core?.invoke) {
        const tauriInfo = await resolveTauriAppInfo();
        if (tauriInfo) {
          tauriOrigin = tauriInfo.origin;
          if (!urlToken && tauriInfo.token) {
            urlToken = tauriInfo.token;
            setAuthToken(tauriInfo.token);
            wsManager.setToken(tauriInfo.token);
          }
        }
      }

      let token = getAuthToken();
      const isTauriShellPage =
        typeof window !== 'undefined' &&
        (window.location.protocol === 'tauri:' || window.location.hostname === 'tauri.localhost');
      const setupStatusUrl =
        isTauriShellPage && tauriOrigin && tauriOrigin !== window.location.origin
          ? `${tauriOrigin}/api/auth/setup-status`
          : '/api/auth/setup-status';

      // 1. Check setup status & local desktop detection
      const setupRes = await fetch(setupStatusUrl);
      if (!setupRes.ok) {
        throw new Error(`Setup status check failed with HTTP ${setupRes.status}`);
      }
      const setupData = await setupRes.json();
      if (!setupData || typeof setupData !== 'object') {
        throw new Error('Invalid setup status payload');
      }

      retryCountRef.current = 0;
      setAuthCheckError(null);

      const isLocal = !!setupData.isLocalDesktop;
      isLocalDesktopRef.current = isLocal;
      setIsLocalDesktop(isLocal);
      setMasterPasswordConfigured(!!setupData.masterPasswordConfigured);

      // Desktop running locally: master password is NOT active/required.
      // Auto-authenticate with local bypass token without prompting.
      if (isLocal) {
        setSetupRequired(false);
        const desktopToken = setupData.token || urlToken || token || 'local';
        setAuthToken(desktopToken);
        wsManager.setToken(desktopToken);
        setIsAuthenticated(true);
        setLoading(false);
        return;
      }

      // Outside / remote access: master password IS active and enforced.
      setSetupRequired(!!setupData.setupRequired);

      if (setupData.setupRequired) {
        setLoading(false);
        return;
      }

      // 2. Verify token if exists (for remote clients)
      if (token) {
        const verifyRes = await fetch('/api/auth/verify', {
          headers: { Authorization: `Bearer ${token}` }
        });
        const verifyData = await verifyRes.json();
        if (verifyData.valid) {
          setIsAuthenticated(true);
        } else {
          clearAuthToken();
          setIsAuthenticated(false);
        }
      } else {
        setIsAuthenticated(false);
      }
    } catch (e) {
      logFetchError('Auth check failed', e);
      const localEnv = isLoopbackOrTauriOrigin();
      setAuthCheckError(
        localEnv
          ? 'Connecting to local T-Line backend...'
          : 'Unable to reach T-Line server. Please check your connection and retry.'
      );
      if (localEnv && retryCountRef.current < 15) {
        retryCountRef.current += 1;
        retryTimerRef.current = setTimeout(() => {
          void checkAuth();
        }, 1000);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSetup = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }
    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      const data = await res.json();
      if (data.success) {
        setAuthToken(data.token);
        wsManager.setToken(data.token);
        setIsAuthenticated(true);
        setSetupRequired(false);
      } else {
        setAuthError(data.error);
      }
    } catch (e) {
      setAuthError('Failed to execute setup.');
    }
  }, [password]);

  const handleLogin = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      const data = await res.json();
      if (data.success) {
        setAuthToken(data.token);
        wsManager.setToken(data.token);
        setIsAuthenticated(true);
      } else {
        setAuthError(data.error);
      }
    } catch (e) {
      setAuthError('Failed to execute login.');
    }
  }, [password]);

  const handleLogout = useCallback((
    setTabs: React.Dispatch<React.SetStateAction<any[]>>,
    setTerminalInstances: React.Dispatch<React.SetStateAction<Record<string, any>>>,
    setActiveTabId: (id: string) => void
  ) => {
    // Desktop running locally does not enforce master-password login; never trap it on LoginForm.
    if (isLocalDesktopRef.current) {
      void checkAuth();
      return;
    }
    clearAuthToken();
    localStorage.removeItem('tline-tabs-v2');
    localStorage.removeItem('tline-terminal-instances-v2');
    localStorage.removeItem('tline-active-tab-id');
    setTabs([]);
    setTerminalInstances({});
    setActiveTabId('');
    setIsAuthenticated(false);
    setPassword('');
  }, [checkAuth]);

  useEffect(() => {
    checkAuth();
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [checkAuth]);

  // Global fetch interceptor to handle 401 (Unauthorized) errors dynamically.
  // When running in Tauri, it attempts to recover the new local bypass token
  // from the main app URL. If recovery succeeds, the failed request is retried
  // transparently. Otherwise, remote clients are logged out.
  useEffect(() => {
    const originalFetch = window.fetch;
    window.fetch = async (input, init) => {
      const requestInit: RequestInit = init || {};
      const urlStr = typeof input === 'string' ? input : (input as Request).url;
      const isAuthEndpoint = urlStr.includes('/api/auth/login') || 
                             urlStr.includes('/api/auth/setup') || 
                             urlStr.includes('/api/auth/verify') ||
                             urlStr.includes('/api/auth/setup-status');

      // Auto-inject Authorization header for non-auth endpoints if missing or null
      let reqInit = requestInit;
      const currentToken = getAuthToken();
      if (currentToken && !isAuthEndpoint) {
        const headers = new Headers(requestInit.headers || {});
        const auth = headers.get('Authorization');
        if (!auth || auth === 'Bearer' || auth === 'Bearer ' || auth === 'Bearer null' || auth === 'Bearer undefined') {
          headers.set('Authorization', `Bearer ${currentToken}`);
          reqInit = { ...requestInit, headers };
        }
      }

      const response = await originalFetch(input, reqInit);

      if (response.status === 401 && !isAuthEndpoint) {
        const oldToken = getAuthToken();
        let tokenUpdated = false;
        let newToken = '';

        // 1. Try to recover token if running in Tauri
        const tauriInfo = await resolveTauriAppInfo();
        if (tauriInfo?.token && tauriInfo.token !== oldToken) {
          newToken = tauriInfo.token;
          setAuthToken(newToken);
          wsManager.setToken(newToken);
          wsManager.reconnect();
          tokenUpdated = true;
        }

        // 1b. If still not updated and on local desktop/loopback, refresh from /api/auth/setup-status
        if (!tokenUpdated && (isLocalDesktopRef.current || isLoopbackOrTauriOrigin())) {
          try {
            const statusRes = await originalFetch('/api/auth/setup-status');
            if (statusRes.ok) {
              const statusData = await statusRes.json();
              if (statusData?.isLocalDesktop) {
                isLocalDesktopRef.current = true;
                setIsLocalDesktop(true);
                if (statusData.token && statusData.token !== oldToken) {
                  newToken = statusData.token;
                  setAuthToken(newToken);
                  wsManager.setToken(newToken);
                  wsManager.reconnect();
                  tokenUpdated = true;
                }
              }
            }
          } catch {
            // Keep local desktop session intact on transient backend errors
          }
        }

        if (tokenUpdated && newToken) {
          // 2. Retry the request with the new token
          const headers = new Headers(reqInit.headers || {});
          headers.set('Authorization', `Bearer ${newToken}`);
          const retryInit = {
            ...reqInit,
            headers
          };
          console.log(`Retrying request to ${urlStr} with recovered token.`);
          return originalFetch(input, retryInit);
        } else if (oldToken && !isLocalDesktopRef.current) {
          // 3. Fallback to logout ONLY for remote sessions whose token was rejected
          console.warn(`Unauthorized request to ${urlStr}. Logging out.`);
          clearAuthToken();
          wsManager.disconnect();
          setIsAuthenticated(false);
        }
      }
      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
  }, [setIsAuthenticated]);

  return {
    setupRequired,
    setSetupRequired,
    isAuthenticated,
    setIsAuthenticated,
    authError,
    setAuthError,
    authCheckError,
    password,
    setPassword,
    loading,
    setLoading,
    isLocalDesktop,
    masterPasswordConfigured,
    checkAuth,
    handleSetup,
    handleLogin,
    handleLogout
  };
}
