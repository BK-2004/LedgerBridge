import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type DataDirMode = 'portable' | 'localappdata' | 'custom' | 'env';

export interface AppDataPaths {
  appDir: string;
  rootDir: string;
  dataDirMode: DataDirMode;
  isPortableMode: boolean;
  appDirWritable: boolean;
  fallbackReason?: string;
  dbDir: string;
  dbFile: string;
  logsDir: string;
  exportsDir: string;
  cacheDir: string;
  backupsDir: string;
  pointerFile: string;
}

export interface StorageStats {
  rootDir: string;
  dbSizeBytes: number;
  logsSizeBytes: number;
  exportsSizeBytes: number;
  exportsFileCount: number;
  freeDiskBytes: number | null;
}

export function getAppRootDir(): string {
  const envAppDir = process.env.TDIS_APP_DIR?.trim();
  if (envAppDir) {
    return path.resolve(envAppDir);
  }
  return process.cwd();
}

export function getLocalAppDataRootDir(): string {
  if (process.platform === 'win32') {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'TallyDataIntelligenceSuite');
  }
  return path.join(os.homedir(), '.tally-data-intelligence-suite');
}

/**
 * Verifies real write access by creating and removing a temporary probe file.
 * Handles read-only folders, missing drives, and permission errors without throwing.
 */
export function isDirectoryWritable(targetDir: string): { ok: boolean; error?: string } {
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    const probe = path.join(targetDir, `.tdis-write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function resolvePointerFile(appDir: string): string {
  const besideApp = path.join(appDir, 'data-dir.json');
  if (fs.existsSync(besideApp)) return besideApp;
  const localAppPointer = path.join(getLocalAppDataRootDir(), 'data-dir.json');
  if (fs.existsSync(localAppPointer)) return localAppPointer;
  // Prefer beside app when appDir is writable, otherwise LocalAppData
  return isDirectoryWritable(appDir).ok ? besideApp : localAppPointer;
}

export function resolveRootDataDir(overrideDir?: string): {
  appDir: string;
  rootDir: string;
  dataDirMode: DataDirMode;
  appDirWritable: boolean;
  fallbackReason?: string;
  pointerFile: string;
} {
  const appDir = getAppRootDir();
  const pointerFile = resolvePointerFile(appDir);

  if (overrideDir && overrideDir.trim()) {
    const resolved = path.resolve(overrideDir.trim());
    const check = isDirectoryWritable(resolved);
    if (!check.ok) {
      throw new Error(`Data directory "${resolved}" is not writable: ${check.error}`);
    }
    return {
      appDir,
      rootDir: resolved,
      dataDirMode: 'custom',
      appDirWritable: isDirectoryWritable(appDir).ok,
      pointerFile,
    };
  }

  const envDir = process.env.TDIS_DATA_DIR?.trim();
  if (envDir) {
    const resolved = path.resolve(envDir);
    return {
      appDir,
      rootDir: resolved,
      dataDirMode: 'env',
      appDirWritable: isDirectoryWritable(appDir).ok,
      pointerFile,
    };
  }

  try {
    if (fs.existsSync(pointerFile)) {
      const parsed = JSON.parse(fs.readFileSync(pointerFile, 'utf8')) as {
        dataDir?: string;
      };
      if (parsed?.dataDir && typeof parsed.dataDir === 'string' && parsed.dataDir.trim()) {
        const customDir = path.resolve(parsed.dataDir.trim());
        const check = isDirectoryWritable(customDir);
        if (check.ok) {
          return {
            appDir,
            rootDir: customDir,
            dataDirMode: 'custom',
            appDirWritable: isDirectoryWritable(appDir).ok,
            pointerFile,
          };
        }
        // Configured custom/removable drive is unavailable; fall back safely without overwriting
        const fallback = getLocalAppDataRootDir();
        return {
          appDir,
          rootDir: fallback,
          dataDirMode: 'localappdata',
          appDirWritable: isDirectoryWritable(appDir).ok,
          fallbackReason: `Configured location "${customDir}" is unavailable (${check.error}); using local fallback.`,
          pointerFile,
        };
      }
    }
  } catch {
    // Ignore malformed pointer file and fall back cleanly
  }

  // Portable default: <appDir>/data when writable, otherwise %LOCALAPPDATA%\TallyDataIntelligenceSuite
  const portableDataDir = path.join(appDir, 'data');
  const portableCheck = isDirectoryWritable(portableDataDir);
  if (portableCheck.ok && process.env.TDIS_FORCE_READONLY_APP !== '1') {
    return {
      appDir,
      rootDir: portableDataDir,
      dataDirMode: 'portable',
      appDirWritable: true,
      pointerFile,
    };
  }

  return {
    appDir,
    rootDir: getLocalAppDataRootDir(),
    dataDirMode: 'localappdata',
    appDirWritable: false,
    fallbackReason: portableCheck.error
      ? `App directory is not writable (${portableCheck.error}); using local user data directory.`
      : 'App directory is read-only; using local user data directory.',
    pointerFile,
  };
}

export function ensureAppDataPaths(overrideDir?: string): AppDataPaths {
  const resolved = resolveRootDataDir(overrideDir);
  const dbDir = path.join(resolved.rootDir, 'db');
  const logsDir = path.join(resolved.rootDir, 'logs');
  const exportsDir = path.join(resolved.rootDir, 'exports');
  const cacheDir = path.join(resolved.rootDir, 'cache');
  const backupsDir = path.join(resolved.rootDir, 'backups');

  for (const dir of [resolved.rootDir, dbDir, logsDir, exportsDir, cacheDir, backupsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return {
    appDir: resolved.appDir,
    rootDir: resolved.rootDir,
    dataDirMode: resolved.dataDirMode,
    isPortableMode: resolved.dataDirMode === 'portable',
    appDirWritable: resolved.appDirWritable,
    fallbackReason: resolved.fallbackReason,
    dbDir,
    dbFile: path.join(dbDir, 'tdis.sqlite'),
    logsDir,
    exportsDir,
    cacheDir,
    backupsDir,
    pointerFile: resolved.pointerFile,
  };
}

export function saveConfiguredDataDir(nextDir: string): AppDataPaths {
  const resolved = path.resolve(nextDir.trim());
  const check = isDirectoryWritable(resolved);
  if (!check.ok) {
    throw new Error(`Cannot use data directory "${resolved}": ${check.error}`);
  }
  const paths = ensureAppDataPaths(resolved);
  const pointerDir = path.dirname(paths.pointerFile);
  fs.mkdirSync(pointerDir, { recursive: true });
  fs.writeFileSync(
    paths.pointerFile,
    JSON.stringify({ dataDir: resolved, updatedAt: new Date().toISOString() }, null, 2),
    'utf8',
  );
  return paths;
}

function getDirSize(dirPath: string): { bytes: number; count: number } {
  if (!fs.existsSync(dirPath)) return { bytes: 0, count: 0 };
  let bytes = 0;
  let count = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isFile()) {
      try {
        bytes += fs.statSync(full).size;
        count += 1;
      } catch {
        // Ignore transient file errors
      }
    } else if (entry.isDirectory()) {
      const sub = getDirSize(full);
      bytes += sub.bytes;
      count += sub.count;
    }
  }
  return { bytes, count };
}

export function getStorageStats(paths: AppDataPaths): StorageStats {
  let dbSizeBytes = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${paths.dbFile}${suffix}`;
    if (fs.existsSync(candidate)) {
      try {
        dbSizeBytes += fs.statSync(candidate).size;
      } catch {
        // Ignore
      }
    }
  }

  const logsInfo = getDirSize(paths.logsDir);
  const exportsInfo = getDirSize(paths.exportsDir);

  let freeDiskBytes: number | null = null;
  try {
    const stat = fs.statfsSync(paths.rootDir);
    freeDiskBytes = Number(stat.bavail) * Number(stat.bsize);
  } catch {
    freeDiskBytes = null;
  }

  return {
    rootDir: paths.rootDir,
    dbSizeBytes,
    logsSizeBytes: logsInfo.bytes,
    exportsSizeBytes: exportsInfo.bytes,
    exportsFileCount: exportsInfo.count,
    freeDiskBytes,
  };
}
