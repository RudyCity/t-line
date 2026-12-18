import React from 'react';
import { ArrowLeft, Folder, FolderPlus, Search, X } from 'lucide-react';
import { FormField, Input, Select, Button } from './Form';

export interface WorkspaceAddModalProps {
  show: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  newWorkspacePath: string;
  setNewWorkspacePath: (val: string) => void;
  newWorkspaceShell: string;
  setNewWorkspaceShell: (val: string) => void;
  handleFolderBrowse: () => void;
  showFolderExplorer: boolean;
  setShowFolderExplorer: (val: boolean) => void;
  explorerPath: string;
  explorerParent: string | null;
  explorerDirs: { name: string; path: string }[];
  fetchDirectoryList: (path: string) => void;
  createWorkspaceFolder: (folderName: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
  folderCreating: boolean;
  /** Opens the explorer at the typed path (or its parent) and suggests the segment to create.
   * Optional so a caller that predates typed-path creation can still render the modal. */
  prepareWorkspaceFolderCreation?: () => Promise<{ ok: boolean; suggestedName?: string; error?: string }>;
  folderPreparing?: boolean;
}

export const WorkspaceAddModal: React.FC<WorkspaceAddModalProps> = ({
  show,
  onClose,
  onSubmit,
  newWorkspacePath,
  setNewWorkspacePath,
  newWorkspaceShell,
  setNewWorkspaceShell,
  handleFolderBrowse,
  showFolderExplorer,
  setShowFolderExplorer,
  explorerPath,
  explorerParent,
  explorerDirs,
  fetchDirectoryList,
  createWorkspaceFolder,
  folderCreating,
  prepareWorkspaceFolderCreation,
  folderPreparing = false
}) => {
  const [showSshHelp, setShowSshHelp] = React.useState(false);
  const [showNewFolderRow, setShowNewFolderRow] = React.useState(false);
  const [explorerSearch, setExplorerSearch] = React.useState('');
  const [newFolderName, setNewFolderName] = React.useState('');
  const [newFolderError, setNewFolderError] = React.useState<string | null>(null);
  const [pathActionError, setPathActionError] = React.useState<string | null>(null);
  const [createFocusRequest, setCreateFocusRequest] = React.useState(0);
  const createInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (show) return;
    setShowNewFolderRow(false);
    setNewFolderName('');
    setNewFolderError(null);
    setPathActionError(null);
    setExplorerSearch('');
  }, [show]);

  // Focus the create input whenever the row opens or a typed path prefills it.
  React.useEffect(() => {
    if (!showNewFolderRow) return;
    createInputRef.current?.focus();
  }, [showNewFolderRow, createFocusRequest]);

  if (!show) return null;

  const searchQuery = explorerSearch.trim().toLowerCase();
  const explorerSearchActive = searchQuery !== '';
  const displayedDirs = explorerSearchActive
    ? explorerDirs.filter((dir) => dir.name.toLowerCase().includes(searchQuery))
    : explorerDirs;

  // A create must never race an in-flight location probe: both disable the row inputs.
  const folderBusy = folderCreating || folderPreparing;
  const folderCreationBlocked = explorerPath === '' || folderBusy;
  const newFolderButtonTitle = explorerPath === ''
    ? 'Open a folder first'
    : folderCreating
      ? 'Creating a folder...'
      : folderPreparing
        ? 'Preparing the folder location...'
        : 'Create a new folder in this directory';
  const pathNewFolderTitle = folderPreparing
    ? 'Preparing the folder location...'
    : folderCreating
      ? 'Creating a folder...'
      : 'Create a new folder at the typed path';

  const openNewFolderRow = () => {
    if (folderCreationBlocked) return;
    setNewFolderName('');
    setNewFolderError(null);
    setShowNewFolderRow(true);
  };

  const cancelNewFolder = () => {
    setShowNewFolderRow(false);
    setNewFolderName('');
    setNewFolderError(null);
  };

  const submitNewFolder = async () => {
    const folderName = newFolderName.trim();
    if (!folderName) {
      setNewFolderError('Enter a folder name.');
      return;
    }
    if (folderBusy) return;
    setNewFolderError(null);
    try {
      const result = await createWorkspaceFolder(folderName);
      if (result.ok) {
        setShowNewFolderRow(false);
        setNewFolderName('');
        setNewFolderError(null);
        return;
      }
      setNewFolderError(result.error || 'Could not create that folder.');
    } catch (error) {
      setNewFolderError(error instanceof Error ? error.message : 'Could not create that folder.');
    }
  };

  const handleNewFolderKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancelNewFolder();
  };

  const handlePrepareNewFolder = async () => {
    if (!prepareWorkspaceFolderCreation) {
      setPathActionError('Folder creation is unavailable.');
      return;
    }
    setPathActionError(null);
    try {
      const result = await prepareWorkspaceFolderCreation();
      if (!result.ok) {
        setPathActionError(result.error || 'Could not open that folder.');
        return;
      }
      setNewFolderError(null);
      setNewFolderName(result.suggestedName ?? '');
      setShowNewFolderRow(true);
      setCreateFocusRequest((value) => value + 1);
    } catch (error) {
      setPathActionError(error instanceof Error ? error.message : 'Could not open that folder.');
    }
  };

  return (
    <div className="modal-overlay" data-tline-overlay="">
      <form onSubmit={onSubmit} className="modal-content glass-panel" style={{ maxWidth: '520px' }}>
        <div className="modal-header">
          <h3 className="modal-title">Track New Workspace</h3>
          <button 
            type="button" 
            className="action-btn" 
            onClick={onClose}
          >
            ×
          </button>
        </div>
        
        <FormField label="Workspace Directory Path (Local or SSH)" error={pathActionError}>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Input 
              type="text" 
              placeholder="e.g. D:\projects\my-repo or ssh://user@host:port/path" 
              value={newWorkspacePath}
              onChange={(e) => {
                setNewWorkspacePath(e.target.value);
                setPathActionError(null);
              }}
              required
              autoFocus
            />
            <Button 
              type="button" 
              variant="secondary"
              style={{ padding: '8px 12px', fontSize: '0.85rem' }} 
              onClick={handleFolderBrowse}
              disabled={newWorkspacePath.startsWith('ssh://')}
            >
              Browse
            </Button>
            {/* Typed-path entry point: hidden while the explorer is open, because the header
                then owns the same action for the directory being browsed. */}
            {!showFolderExplorer && (
              <Button
                type="button"
                variant="secondary"
                style={{ padding: '8px 12px', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '8px', whiteSpace: 'nowrap' }}
                onClick={() => void handlePrepareNewFolder()}
                disabled={folderPreparing || folderCreating}
                title={pathNewFolderTitle}
                aria-busy={folderPreparing}
                aria-expanded={showNewFolderRow}
                aria-controls={showNewFolderRow ? 'folder-create-row' : undefined}
              >
                <FolderPlus size={14} />
                New Folder
              </Button>
            )}
          </div>
        </FormField>

        <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: '16px', marginTop: '-8px' }}>
          <button
            type="button"
            onClick={() => setShowSshHelp(!showSshHelp)}
            className="action-btn"
            style={{ fontSize: '0.75rem', padding: '4px 8px', color: 'var(--color-primary)', background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', textDecoration: 'underline' }}
          >
            {showSshHelp ? 'Hide SSH Setup Guide' : 'Show SSH Setup Guide'}
          </button>
        </div>

        {showSshHelp && (
          <div className="glass-panel" style={{ padding: '14px', fontSize: '0.75rem', lineHeight: '1.45', marginBottom: '16px', border: '1px solid var(--border-color)', borderRadius: '8px', backgroundColor: 'rgba(255, 255, 255, 0.02)', maxHeight: '350px', overflowY: 'auto' }}>
            <h4 style={{ fontWeight: '600', marginBottom: '6px', color: 'var(--text-main)', fontSize: '0.8rem' }}>SSH Workspace Setup Guide</h4>
            
            <p style={{ color: 'var(--text-muted)', marginBottom: '10px' }}>
              To track a remote project, type the path in the input field above in this format:
              <code style={{ display: 'block', padding: '6px', margin: '4px 0', backgroundColor: 'var(--bg-main)', borderRadius: '4px', fontFamily: 'monospace', color: 'var(--color-info)' }}>
                ssh://user@host:port/path/to/project
              </code>
            </p>

            <h5 style={{ fontWeight: '600', marginBottom: '4px', color: 'var(--text-main)' }}>Step 1: Generate SSH Key (on Local Machine)</h5>
            <p style={{ color: 'var(--text-muted)', marginBottom: '6px' }}>
              If you don't have an SSH key, open your local terminal (CMD/PowerShell/Bash) and run:
            </p>
            <code style={{ display: 'block', padding: '6px', backgroundColor: 'var(--bg-main)', borderRadius: '4px', fontFamily: 'monospace', color: 'var(--text-main)', marginBottom: '10px' }}>
              ssh-keygen -t ed25519
            </code>

            <h5 style={{ fontWeight: '600', marginBottom: '4px', color: 'var(--text-main)' }}>Step 2: Copy Key to Remote Server</h5>
            <p style={{ color: 'var(--text-muted)', marginBottom: '6px' }}>
              Run the corresponding command based on your local Operating System:
            </p>
            
            <div style={{ marginBottom: '8px' }}>
              <strong style={{ color: 'var(--text-main)', display: 'block', marginBottom: '2px' }}>Windows (PowerShell):</strong>
              <code style={{ display: 'block', padding: '6px', backgroundColor: 'var(--bg-main)', borderRadius: '4px', fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: 'var(--text-main)' }}>
                {"cat $HOME/.ssh/id_ed25519.pub | ssh -p port user@host \"mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys\""}
              </code>
            </div>

            <div style={{ marginBottom: '10px' }}>
              <strong style={{ color: 'var(--text-main)', display: 'block', marginBottom: '2px' }}>Linux / macOS / Git Bash:</strong>
              <code style={{ display: 'block', padding: '6px', backgroundColor: 'var(--bg-main)', borderRadius: '4px', fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: 'var(--text-main)' }}>
                ssh-copy-id -p port user@host
              </code>
            </div>

            <h5 style={{ fontWeight: '600', marginBottom: '4px', color: 'var(--text-main)' }}>Step 3: Verify Connection</h5>
            <p style={{ color: 'var(--text-muted)' }}>
              Ensure you can log in directly using <code style={{ fontFamily: 'monospace' }}>ssh -p port user@host</code> from a regular terminal without being prompted for a password.
            </p>
          </div>
        )}

        {/* Web-based directory browser container */}
        {showFolderExplorer && (
          <div className="form-group">
            <div className="folder-explorer">
              <div className="folder-explorer-top">
                <div className="folder-explorer-header">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '300px' }}>
                    Path: {explorerPath || 'Drives'}
                  </span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="action-btn folder-create-trigger"
                      onClick={openNewFolderRow}
                      disabled={folderCreationBlocked}
                      title={newFolderButtonTitle}
                      aria-expanded={showNewFolderRow}
                      aria-controls={showNewFolderRow ? 'folder-create-row' : undefined}
                      style={{ fontSize: '0.7rem', padding: '2px 4px', display: 'flex', alignItems: 'center', gap: '4px' }}
                    >
                      <FolderPlus size={12} />
                      New Folder
                    </button>
                    {explorerParent !== null && (
                      <button 
                        type="button" 
                        className="action-btn" 
                        onClick={() => fetchDirectoryList(explorerParent)}
                        style={{ fontSize: '0.75rem', padding: '3px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                        title={explorerParent === '' ? 'Go back to drives list' : 'Go back to parent folder'}
                      >
                        <ArrowLeft size={12} />
                        {explorerParent === '' ? 'Drives' : 'Back'}
                      </button>
                    )}
                    <button 
                      type="button" 
                      className="action-btn" 
                      onClick={() => {
                        setNewWorkspacePath(explorerPath);
                        setShowFolderExplorer(false);
                      }}
                      style={{ color: 'var(--color-success)', fontSize: '0.7rem', padding: '2px 4px' }}
                    >
                      Select
                    </button>
                    <button 
                      type="button" 
                      className="action-btn action-btn-danger" 
                      onClick={() => setShowFolderExplorer(false)}
                      style={{ fontSize: '0.7rem', padding: '2px 4px' }}
                    >
                      Close
                    </button>
                  </div>
                </div>
                {showNewFolderRow && (
                  <div
                    id="folder-create-row"
                    className="folder-create-row"
                    role="group"
                    aria-label="Create new folder"
                    aria-busy={folderBusy}
                    onKeyDown={handleNewFolderKeyDown}
                  >
                    <div className="folder-create-controls">
                      <input
                        ref={createInputRef}
                        type="text"
                        className="folder-create-input"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          e.preventDefault();
                          e.stopPropagation();
                          void submitNewFolder();
                        }}
                        placeholder="e.g. my-app or clients/my-app"
                        aria-label="New folder name"
                        disabled={folderBusy}
                      />
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void submitNewFolder()}
                        disabled={folderBusy || !newFolderName.trim()}
                        aria-busy={folderCreating}
                      >
                        {folderCreating ? 'Creating...' : 'Create'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={cancelNewFolder}
                        disabled={folderBusy}
                      >
                        Cancel
                      </Button>
                    </div>
                    {newFolderError && (
                      <p className="folder-create-error" role="alert">{newFolderError}</p>
                    )}
                  </div>
                )}
              </div>
              {!showNewFolderRow && (
                <div className="ws-search-bar" style={{ margin: '0', padding: '6px 10px' }}>
                  <Search size={12} className="ws-search-icon" />
                  <input
                    type="text"
                    className="ws-search-input"
                    placeholder="Search folders..."
                    value={explorerSearch}
                    onChange={(e) => setExplorerSearch(e.target.value)}
                    aria-label="Search folders in this directory"
                  />
                  {explorerSearch !== '' && (
                    <button
                      type="button"
                      className="ws-search-clear"
                      onClick={() => setExplorerSearch('')}
                      title="Clear search"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {displayedDirs.map(d => (
                  <button
                    key={d.path}
                    type="button"
                    className="folder-explorer-item"
                    onClick={() => fetchDirectoryList(d.path)}
                  >
                    <Folder size={14} style={{ color: 'var(--color-info)', marginRight: '6px' }} />
                    <span>{d.name}</span>
                  </button>
                ))}
                {displayedDirs.length === 0 && (
                  <div style={{ fontSize: '0.75rem', padding: '12px', color: 'var(--text-dark)', textAlign: 'center' }}>
                    {explorerSearchActive ? (
                      'No folders match the search.'
                    ) : (
                      <>
                        (Empty or Access Denied)
                        {explorerPath !== '' && !showNewFolderRow && (
                          <span className="folder-create-empty-hint">Use "New Folder" above to create the first folder here.</span>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <FormField label="Default Shell for Workspace">
          <Select 
            value={newWorkspaceShell} 
            onChange={(val) => setNewWorkspaceShell(val)}
            options={[
              { value: 'powershell', label: 'PowerShell' },
              { value: 'cmd', label: 'Command Prompt (CMD)' },
              { value: 'gitbash', label: 'Git Bash' },
              { value: 'wsl', label: 'WSL (Linux)' }
            ]}
          />
        </FormField>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
          <Button 
            type="button" 
            variant="secondary" 
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button type="submit">Track Workspace</Button>
        </div>
      </form>
    </div>
  );
};
