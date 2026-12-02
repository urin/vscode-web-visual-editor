import path from 'path';

// NOTE Work on the path part of URIs, not on file system paths, so that the scheme and
// authority of remote documents (e.g. `vscode-remote://ssh-remote+host/...`) are preserved.

// Resolve `rootPath` against the path of the workspace folder.
// Returns undefined when the resolved path is outside the workspace folder.
export function resolveRootPath(workspacePath: string, rootPath: string): string | undefined {
  const normalized = rootPath.replace(/\\/g, '/').replace(
    /^\/?([a-zA-Z]):/, (_, drive: string) => `/${drive.toLowerCase()}:`
  );
  const resolved = path.posix.resolve(workspacePath, normalized);
  const relative = path.posix.relative(workspacePath, resolved);
  if (relative.startsWith('..') || path.posix.isAbsolute(relative)) { return undefined; }
  return resolved;
}

// Treat a path as a local resource if it resolves to the same origin as a dummy
// base URL. This excludes absolute URLs (`https://...`), protocol-relative URLs
// (`//cdn.example.com/...`), and special schemes (`mailto:`, `data:`, etc., which
// resolve to an opaque origin), while including normal relative paths and
// root-relative paths (e.g., `/scripts/main.js`). A fragment-only reference (`#icon`)
// refers to the document itself.
export function isLocalResource(uri: string): boolean {
  if (uri.trim().startsWith('#')) { return false; }
  const base = 'https://wve-local-resource.invalid/';
  return new URL(uri, base).origin === new URL(base).origin;
}

// Resolve a local resource reference against the directory of the document, or against
// the root directory if it is root-relative.
// NOTE Treat backslashes as slashes as browsers do for http(s) URLs.
export function resolveResourcePath(uri: string, curdirPath: string, rootPath: string): string {
  uri = uri.replace(/\\/g, '/');
  const base = uri.startsWith('/') ? rootPath : curdirPath;
  let relative = uri.replace(/^\/+/, '').replace(/[?#].*$/, '');
  try { relative = decodeURIComponent(relative); } catch { /* Use as is if malformed */ }
  return path.posix.resolve(base, relative);
}
