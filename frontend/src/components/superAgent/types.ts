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
