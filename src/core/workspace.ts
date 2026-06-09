import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Project root (this file lives at <root>/src/core/workspace.ts). Used to locate
// the bundled sample data that agents fall back to when nothing was uploaded.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Returns a path-safety function confined to ONE workspace root. Resolving every
 * path against `root` and rejecting escapes is our per-session isolation boundary
 * (so one user's session can't read another's files or the server's secrets).
 */
export function makeSafePath(root: string) {
  return (p: string): string => {
    const resolved = path.resolve(root, p);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error(`Access denied: "${p}" is outside the workspace.`);
    }
    return resolved;
  };
}

/**
 * Resolves a data file for a session: if the user UPLOADED it into their
 * workspace, use that; otherwise fall back to the bundled sample data. This is
 * what makes the app work out-of-the-box AND fully customizable per user.
 */
export function resolveDataFile(
  workspace: string,
  filename: string,
  ...bundledSegments: string[]
): string {
  const inWorkspace = path.join(workspace, filename);
  if (fs.existsSync(inWorkspace)) return inWorkspace;
  return path.join(PROJECT_ROOT, ...bundledSegments);
}

export { PROJECT_ROOT };
