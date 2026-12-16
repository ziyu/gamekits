import {
  createPlatformUnsupportedError,
  type FsBaseDir,
  type FsOptions,
  type PlatformFileSystem,
  type PlatformPath
} from "@gamekits/platform-core";
import type { NshFileSystemOptions, NshPathLike } from "./types";

export function createNshPath(delegate?: NshPathLike): PlatformPath {
  if (delegate) {
    return {
      join: (...parts) => delegate.join(...parts),
      dirname: (target) => delegate.dirname(target),
      basename: (target) => delegate.basename(target),
      normalize: (target) => delegate.normalize(target)
    };
  }
  return {
    join(...parts) {
      return normalizePosix(parts.filter(Boolean).join("/"));
    },
    dirname(target) {
      const normalized = normalizePosix(target);
      const index = normalized.lastIndexOf("/");
      if (index < 0) return ".";
      return index === 0 ? "/" : normalized.slice(0, index);
    },
    basename(target) {
      const normalized = normalizePosix(target);
      const index = normalized.lastIndexOf("/");
      return index < 0 ? normalized : normalized.slice(index + 1);
    },
    normalize: normalizePosix
  };
}

export function createNshFileSystem(options: NshFileSystemOptions): PlatformFileSystem {
  const path = createNshPath(options.path);
  const dirMode = options.dirMode ?? 0o700;
  const resolveTarget = (target: string, fsOptions?: FsOptions): string => {
    const baseDir = fsOptions?.baseDir;
    const prefix = baseDir ? options.baseDirs?.[baseDir] : undefined;
    if (!prefix || target.startsWith("/") || target.startsWith("${")) {
      return target;
    }
    return path.join(prefix, target);
  };

  const fileSystem: PlatformFileSystem = {
    readText: (target, fsOptions) => options.fs.readFile(resolveTarget(target, fsOptions), "utf8"),
    writeText: (target, content, fsOptions) =>
      options.fs.writeFile(resolveTarget(target, fsOptions), content),
    readBinary: async (target, fsOptions) => {
      const bytes = await options.fs.readFile(resolveTarget(target, fsOptions));
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    },
    writeBinary: (target, content, fsOptions) =>
      options.fs.writeFile(resolveTarget(target, fsOptions), content),
    async exists(target, fsOptions) {
      try {
        await options.fs.lstat(resolveTarget(target, fsOptions));
        return true;
      } catch (error) {
        if ((error as { code?: string } | null)?.code === "ENOENT") {
          return false;
        }
        throw error;
      }
    },
    remove: (target, fsOptions) => options.fs.unlink(resolveTarget(target, fsOptions)),
    async createDir(target, fsOptions) {
      await options.fs.mkdir(resolveTarget(target, fsOptions), {
        recursive: fsOptions?.recursive ?? false,
        mode: dirMode
      });
    },
    async listDir(target, fsOptions) {
      const resolved = resolveTarget(target, fsOptions);
      const entries = await options.fs.readdir(resolved, { withFileTypes: true });
      return entries.map((entry) => ({
        name: entry.name,
        path: path.join(resolved, entry.name),
        isFile: !entry.isDirectory(),
        isDirectory: entry.isDirectory()
      }));
    }
  };

  if (options.replaceFile) {
    const replace = options.replaceFile;
    fileSystem.replaceFile = async (source, destination, fsOptions) => {
      await replace(resolveTarget(source, fsOptions), resolveTarget(destination, fsOptions));
    };
  }

  return fileSystem;
}

export function createUnavailableNshFileSystem(platformId: string): PlatformFileSystem {
  const unsupported = (capability: string) => () =>
    Promise.reject(createPlatformUnsupportedError(platformId, capability));
  return {
    readText: unsupported("fs.read"),
    writeText: unsupported("fs.write"),
    readBinary: unsupported("fs.read"),
    writeBinary: unsupported("fs.write"),
    exists: unsupported("fs.read"),
    remove: unsupported("fs.write"),
    createDir: unsupported("fs.write"),
    listDir: unsupported("fs.read")
  };
}

export function defaultNshBaseDirs(): Partial<Record<FsBaseDir, string>> {
  return {
    appData: "${dataDir}",
    appConfig: "${dataDir}",
    appCache: "${cacheDir}",
    temp: "${tempDir}"
  };
}

function normalizePosix(raw: string): string {
  const absolute = raw.startsWith("/");
  const segments = raw.split("/");
  const stack: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!absolute) {
        stack.push("..");
      }
      continue;
    }
    stack.push(segment);
  }
  const joined = stack.join("/");
  if (absolute) return `/${joined}`;
  return joined || ".";
}
