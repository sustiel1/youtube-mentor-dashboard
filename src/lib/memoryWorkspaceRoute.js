// Route for the Ticker Memory Hub screen (plan §7.1, H-15). Same idea as workspaceLibraryRoute.js:
// a real path so reload / links work. The filters themselves live in the query string and are
// read / written by MemoryWorkspace (see src/lib/memory/hubAdapters.js).
export const MEMORY_WORKSPACE_PATH = '/workspace-memory';
export const MEMORY_WORKSPACE_PAGE = 'WorkspaceMemory';

export function isMemoryWorkspacePath(pathname = '/') {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/';
  return path === MEMORY_WORKSPACE_PATH;
}

// URL for navigation into the screen; an optional query string (without '?') keeps filters.
export function getMemoryWorkspaceUrl(query = '') {
  const q = String(query || '').replace(/^\?/, '');
  return `${MEMORY_WORKSPACE_PATH}${q ? `?${q}` : ''}`;
}
