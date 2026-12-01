export type SafePermissionState = PermissionState | "stale";

/**
 * Queries handle permission with a short timeout so a zombie/broken Mojo handle
 * restored from IndexedDB after extension reloads can never deadlock queues or UI.
 */
export function safeQueryPermission(
  handle: FileSystemDirectoryHandle | null | undefined,
  mode: "read" | "readwrite",
  timeoutMs = 1500,
): Promise<SafePermissionState> {
  if (!handle) return Promise.resolve("stale");
  return new Promise<SafePermissionState>((resolve) => {
    let settled = false;
    const done = (val: SafePermissionState) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(val);
      }
    };
    const timer = setTimeout(() => done("stale"), timeoutMs);
    try {
      handle.queryPermission({ mode }).then(done, () => done("stale"));
    } catch {
      done("stale");
    }
  });
}

/**
 * Requests handle permission inside a user gesture with a timeout guard so Chrome
 * silently dropping/hanging the permission prompt never freezes settings controls.
 */
export function safeRequestPermission(
  handle: FileSystemDirectoryHandle | null | undefined,
  mode: "read" | "readwrite",
  timeoutMs = 8000,
): Promise<SafePermissionState> {
  if (!handle) return Promise.resolve("stale");
  return new Promise<SafePermissionState>((resolve) => {
    let settled = false;
    const done = (val: SafePermissionState) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(val);
      }
    };
    const timer = setTimeout(() => done("stale"), timeoutMs);
    try {
      handle.requestPermission({ mode }).then(done, () => done("stale"));
    } catch {
      done("stale");
    }
  });
}

/**
 * Compares two directory handles safely; falls back to directory name match if
 * the old handle throws AbortError or hangs due to a dead Mojo pipe.
 */
export function safeIsSameEntry(
  a: FileSystemDirectoryHandle,
  b: FileSystemDirectoryHandle | null | undefined,
  timeoutMs = 1500,
): Promise<boolean> {
  if (!b) return Promise.resolve(false);
  const fallback = () => Boolean(b.name && a.name === b.name);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (val: boolean) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(val);
      }
    };
    const timer = setTimeout(() => done(fallback()), timeoutMs);
    try {
      a.isSameEntry(b).then(done, () => done(fallback()));
    } catch {
      done(fallback());
    }
  });
}
