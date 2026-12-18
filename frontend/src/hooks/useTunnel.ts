import { useState, useEffect } from 'react';
import { logFetchError } from '../utils/network';

export interface TunnelItemStatus {
  active: boolean;
  url: string | null;
  type: 'quick' | 'token' | 'none';
  error: string | null;
  port?: number;
}

export interface MultiTunnelStatus {
  tline: TunnelItemStatus;
  customs: TunnelItemStatus[];
}

/**
 * Tunnel status is polled, and this hook feeds the whole application shell.
 * Returning the previous object when nothing moved keeps an unchanged poll from
 * re-rendering every dashboard surface (the other poll hooks compare the same
 * way, see useWorkspaces/useGitStatus/useSystemStats).
 */
function tunnelItemEqual(a: TunnelItemStatus, b: TunnelItemStatus): boolean {
  return (
    a.active === b.active &&
    a.url === b.url &&
    a.type === b.type &&
    a.error === b.error &&
    (a.port ?? 0) === (b.port ?? 0)
  );
}

function tunnelStatusEqual(a: MultiTunnelStatus, b: MultiTunnelStatus): boolean {
  if (!tunnelItemEqual(a.tline, b.tline)) return false;
  if (a.customs.length !== b.customs.length) return false;
  return a.customs.every((item, index) => tunnelItemEqual(item, b.customs[index]));
}

export function useTunnel(
  isAuthenticated: boolean,
  showAlert: (title: string, message: string) => void,
  masterPasswordConfigured: boolean = true,
  onOpenSecuritySettings?: () => void
) {
  const [tunnelStatus, setTunnelStatus] = useState<MultiTunnelStatus>({
    tline: { active: false, url: null, type: 'none', error: null },
    customs: []
  });
  const [showTunnelModal, setShowTunnelModal] = useState<boolean>(false);
  const [showManagerModal, setShowManagerModal] = useState<boolean>(false);
  const [tunnelToken, setTunnelToken] = useState<string>('');
  const [tunnelLoading, setTunnelLoading] = useState<{ tline: boolean; custom: boolean }>({
    tline: false,
    custom: false
  });
  const [tunnelTarget, setTunnelTarget] = useState<'tline' | 'custom'>('tline');
  const [customTunnelPort, setCustomTunnelPort] = useState<number>(80);

  const fetchTunnelStatus = async () => {
    try {
      const res = await fetch('/api/tunnel/status', {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      const data = await res.json();
      const next: MultiTunnelStatus = {
        tline: data.tline || { active: false, url: null, type: 'none', error: null },
        customs: data.customs || []
      };
      setTunnelStatus(prev => (tunnelStatusEqual(prev, next) ? prev : next));
    } catch (e) {
      logFetchError('Failed to fetch tunnel status', e);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;

    // Skip hidden windows the way the other pollers do: a minimized desktop app
    // has nothing to repaint, and the tunnel cannot silently change while the
    // user is looking at another window.
    const poll = () => {
      if (!document.hidden) void fetchTunnelStatus();
    };
    poll();
    const interval = setInterval(poll, 5000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [isAuthenticated]);

  const handleStartTunnel = async (target: 'tline' | 'custom', type: 'quick' | 'token', customPort?: number) => {
    // Security alert: Warn and require master password if attempting to expose t-line tunnel
    if (target === 'tline' && !masterPasswordConfigured) {
      showAlert(
        'Peringatan Keamanan Master Password',
        'Master password belum dipasang! Menjalankan tunnel t-line tanpa master password akan membiarkan akses remote terbuka tanpa otentikasi. Silakan pasang master password di Settings > Security terlebih dahulu.'
      );
      if (onOpenSecuritySettings) {
        onOpenSecuritySettings();
      }
      return;
    }

    if (type === 'token') {
      setTunnelTarget(target);
      if (target === 'custom' && customPort) {
        setCustomTunnelPort(customPort);
      }
      setShowTunnelModal(true);
      return;
    }
    
    setTunnelLoading(prev => ({ ...prev, [target]: true }));
    try {
      const res = await fetch('/api/tunnel/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ type: 'quick', target, port: customPort })
      });
      const data = await res.json();
      if (data.success) {
        await fetchTunnelStatus();
      } else {
        showAlert('Tunnel Error', data.error);
      }
    } catch (e) {
      showAlert('Tunnel Error', 'Failed to start quick tunnel.');
    } finally {
      setTunnelLoading(prev => ({ ...prev, [target]: false }));
    }
  };

  const handleStartTokenTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tunnelToken) return;

    const target = tunnelTarget;
    if (target === 'tline' && !masterPasswordConfigured) {
      setShowTunnelModal(false);
      showAlert(
        'Peringatan Keamanan Master Password',
        'Master password belum dipasang! Menjalankan named tunnel t-line tanpa master password akan membiarkan akses remote terbuka. Silakan pasang master password di Settings > Security terlebih dahulu.'
      );
      if (onOpenSecuritySettings) {
        onOpenSecuritySettings();
      }
      return;
    }

    setTunnelLoading(prev => ({ ...prev, [target]: true }));
    try {
      const res = await fetch('/api/tunnel/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ 
          type: 'token', 
          token: tunnelToken, 
          target,
          port: target === 'custom' ? customTunnelPort : undefined
        })
      });
      const data = await res.json();
      if (data.success) {
        setShowTunnelModal(false);
        setTunnelToken('');
        await fetchTunnelStatus();
      } else {
        showAlert('Tunnel Error', data.error);
      }
    } catch (e) {
      showAlert('Tunnel Error', 'Failed to start named tunnel.');
    } finally {
      setTunnelLoading(prev => ({ ...prev, [target]: false }));
    }
  };

  const handleStopTunnel = async (target: 'tline' | 'custom', port?: number) => {
    setTunnelLoading(prev => ({ ...prev, [target]: true }));
    try {
      const res = await fetch('/api/tunnel/stop', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ target, port })
      });
      const data = await res.json();
      if (data.success) {
        await fetchTunnelStatus();
      }
    } catch (e) {
      logFetchError('Failed to stop tunnel', e);
    } finally {
      setTunnelLoading(prev => ({ ...prev, [target]: false }));
    }
  };

  return {
    tunnelStatus,
    showTunnelModal,
    setShowTunnelModal,
    showManagerModal,
    setShowManagerModal,
    tunnelToken,
    setTunnelToken,
    tunnelLoading,
    fetchTunnelStatus,
    handleStartTunnel,
    handleStartTokenTunnel,
    handleStopTunnel,
    tunnelTarget,
    setTunnelTarget,
    customTunnelPort,
    setCustomTunnelPort
  };
}
