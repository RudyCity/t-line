import { useState, useCallback } from 'react';
import { version } from '../../package.json';
import { logFetchError } from '../utils/network';

const DEFAULT_VERSION = version || '1.3.397';

// Tauri loads the page before the Bun backend finishes listening on
// :5779, so the first /api/system/version request can be refused (or
// answered 502 by the Vite proxy). Retry briefly before giving up.
const LOCAL_VERSION_MAX_ATTEMPTS = 3;
const LOCAL_VERSION_RETRY_DELAY_MS = 1000;

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(() => resolve(), ms);
  });

export function useUpdateChecker() {
  const [appVersion, setAppVersion] = useState<string>(DEFAULT_VERSION);
  const [latestVersion, setLatestVersion] = useState<string>('');
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);

  const isVersionGreater = (latest: string, current: string): boolean => {
    const lParts = latest.split('.').map(Number);
    const cParts = current.split('.').map(Number);
    for (let i = 0; i < Math.max(lParts.length, cParts.length); i++) {
      const l = lParts[i] || 0;
      const c = cParts[i] || 0;
      if (l > c) return true;
      if (l < c) return false;
    }
    return false;
  };

  const checkUpdates = useCallback(async (currentVer: string) => {
    try {
      if (typeof window !== 'undefined' && navigator && !navigator.onLine) {
        return; // Skip checking if browser is offline
      }
      const res = await fetch('https://api.github.com/repos/RudyCity/t-line/releases/latest');
      if (!res.ok) return;
      const data = await res.json();
      const latest = data.tag_name;
      if (!latest) return;
      const cleanLatest = latest.startsWith('v') ? latest.slice(1) : latest;
      const cleanCurrent = currentVer.startsWith('v') ? currentVer.slice(1) : currentVer;
      
      if (isVersionGreater(cleanLatest, cleanCurrent)) {
        setLatestVersion(cleanLatest);
        setUpdateAvailable(true);
        
        // Dispatch toast notification after a small delay
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('tline-toast', {
            detail: { message: `New Update Available: v${cleanLatest}! Click the version badge in the footer to download.` }
          }));
        }, 3000);
      } else {
        setUpdateAvailable(false);
      }
    } catch (err) {
      logFetchError('Failed to check for updates', err);
    }
  }, []);

  const fetchLocalVersion = useCallback(async () => {
    for (let attempt = 1; attempt <= LOCAL_VERSION_MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetch('/api/system/version');
        // 502 from the Vite dev proxy means the backend is not listening
        // yet; retry instead of falling back to the bundled version.
        if (res.status === 502 && attempt < LOCAL_VERSION_MAX_ATTEMPTS) {
          await delay(LOCAL_VERSION_RETRY_DELAY_MS);
          continue;
        }
        if (!res.ok) {
          checkUpdates(DEFAULT_VERSION);
          return;
        }
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          checkUpdates(DEFAULT_VERSION);
          return;
        }
        const data = await res.json();
        if (data && data.version) {
          setAppVersion(data.version);
          checkUpdates(data.version);
        } else {
          checkUpdates(DEFAULT_VERSION);
        }
        return;
      } catch (e) {
        if (attempt < LOCAL_VERSION_MAX_ATTEMPTS) {
          await delay(LOCAL_VERSION_RETRY_DELAY_MS);
          continue;
        }
        logFetchError('Failed to fetch local version', e);
        checkUpdates(DEFAULT_VERSION);
      }
    }
  }, [checkUpdates]);

  return {
    appVersion,
    latestVersion,
    updateAvailable,
    fetchLocalVersion
  };
}

