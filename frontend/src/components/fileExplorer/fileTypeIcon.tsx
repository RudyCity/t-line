import {
  Container,
  Database,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileLock2,
  FileTerminal,
  FileText,
  FileType,
  FileVideo,
  Palette,
  type LucideIcon
} from 'lucide-react';
import { getFileVisual, type FileIconFamily } from './fileVisuals';

/** One glyph per family keeps the tree scannable while color encodes the type. */
const FAMILY_ICONS: Record<FileIconFamily, LucideIcon> = {
  typescript: FileCode,
  javascript: FileCode,
  json: FileJson,
  markup: FileCode,
  style: Palette,
  docs: FileText,
  config: FileCog,
  shell: FileTerminal,
  script: FileCode,
  systems: FileCode,
  data: Database,
  image: FileImage,
  font: FileType,
  video: FileVideo,
  audio: FileAudio,
  archive: FileArchive,
  document: File,
  deploy: Container,
  lock: FileLock2,
  default: File
};

export interface FileTypeIconProps {
  /** File name or full path; the extension decides glyph and color. */
  name: string;
  size?: number;
  className?: string;
}

/** Extension-colored file glyph shared by the explorer, tab strip and editor. */
export function FileTypeIcon({ name, size = 14, className }: FileTypeIconProps) {
  const { color, family } = getFileVisual(name);
  const Icon = FAMILY_ICONS[family];
  return (
    <Icon
      size={size}
      className={className}
      style={{ color, flexShrink: 0 }}
      aria-hidden="true"
    />
  );
}
