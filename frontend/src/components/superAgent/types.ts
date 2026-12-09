import type { WorkspaceInfo } from '../../hooks/useTerminals';

export interface SuperAgentConsoleProps {
  activeWorkspacePath?: string;
  workspaces?: WorkspaceInfo[];
  onOpenSettings?: () => void;
  onLoadingChange?: (isLoading: boolean) => void;
  onOpenFile?: (filePath: string, fileName?: string) => void;
  onOpenDiffTab?: (commitHash: string, filePath: string, worktreePath?: string) => void;
  onOpenStudio?: () => void;
  browserHandoff?: { id: string; workspacePath: string; instruction: string; createdAt: number } | null;
  onBrowserHandoffConsumed?: (id: string) => void;
  pdfHandoff?: { id: string; workspacePath: string; instruction: string; createdAt: number } | null;
  onPdfHandoffConsumed?: (id: string) => void;
}

export interface ModelPreset {
  id: string;
  name: string;
  description: string;
  models: Record<string, { providerProfileId: string; model: string } | string | any>;
}

export interface ComposerAttachment {
  id: string;
  file: File;
  type: 'image' | 'document';
  previewUrl?: string;
}

export interface SendOptions {
  preserveDraft?: boolean;
  skipHistory?: boolean;
}

export type SendHandler = (customPrompt?: string, options?: SendOptions) => Promise<void>;

export type SettingsTab =
  | 'login'
  | 'presets'
  | 'execution'
  | 'monitor'
  | 'mcp'
  | 'skills'
  | 'memory'
  | 'chains';
