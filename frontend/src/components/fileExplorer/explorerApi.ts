import { getAuthToken } from '../../utils/tokenStorage';

export interface FsItem {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface TreeNode extends FsItem {
  children?: TreeNode[];
  expanded?: boolean;
  loaded?: boolean;
}

const exploreCache = new Map<string, { data: FsItem[]; timestamp: number }>();
const CACHE_TTL = 15000; // 15 seconds Cache TTL

export function clearExplorerCache() {
  exploreCache.clear();
}

export async function fetchExplore(dirPath: string, token: string, force = false): Promise<FsItem[]> {
  const cacheKey = `${dirPath}`;
  const cached = exploreCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }
  const authToken = token || getAuthToken() || '';
  const res = await fetch(`/api/fs/explore?path=${encodeURIComponent(dirPath)}`, {
    headers: { Authorization: `Bearer ${authToken}` }
  });
  if (!res.ok) throw new Error('Failed to fetch directory');
  const data = await res.json();
  exploreCache.set(cacheKey, { data: data.contents, timestamp: Date.now() });
  return data.contents as FsItem[];
}

export async function fetchFileContent(filePath: string, token: string): Promise<string> {
  const authToken = token || getAuthToken() || '';
  const res = await fetch(`/api/fs/read?path=${encodeURIComponent(filePath)}`, {
    headers: { Authorization: `Bearer ${authToken}` }
  });
  if (!res.ok) throw new Error('Failed to read file');
  const data = await res.json();
  return data.content as string;
}
