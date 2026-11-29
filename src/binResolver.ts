import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// GUI-launched VS Code (Dock, Launchpad, `open -a`) doesn't inherit a login
// shell's PATH, so Homebrew/npm-global install locations are often missing.
// Resolve against PATH first, then fall back to common install dirs, before
// giving up and letting the OS try the bare name (which will ENOENT with a
// clear error if it's genuinely not installed).
const EXTRA_DIRS = [
  '/usr/local/bin',
  '/opt/homebrew/bin',
  path.join(os.homedir(), '.npm-global', 'bin'),
  path.join(os.homedir(), '.local', 'bin')
];

const cache = new Map<string, string>();

export function resolveBin(name: string): string {
  const cached = cache.get(name);
  if (cached) {
    return cached;
  }

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter);
  for (const dir of [...pathDirs, ...EXTRA_DIRS]) {
    if (!dir) {
      continue;
    }
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) {
      cache.set(name, candidate);
      return candidate;
    }
  }

  cache.set(name, name);
  return name;
}
