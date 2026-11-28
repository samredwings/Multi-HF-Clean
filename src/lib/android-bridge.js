/** Promise-based client for the Android WebView JavaScript interface. */
const DEFAULT_BRIDGE_TIMEOUT_MS = 150_000;

export function createAndroidBridgeClient({ target = globalThis.window, timeoutMs = DEFAULT_BRIDGE_TIMEOUT_MS } = {}) {
  const bridge = target?.MultiHFAndroid ?? null;
  const pending = new Map();
  let nextId = 0;

  function settle(id, result) {
    const operation = pending.get(id);
    if (!operation) return;
    clearTimeout(operation.timer);
    pending.delete(id);
    operation.resolve(result);
  }

  const callbacks = target ? (target.MultiHFAndroidCallbacks ?? {}) : {};
  callbacks.onSaveResult = (id, success, message) => {
    settle(id, { ok: success === true, message: String(message ?? "") });
  };
  callbacks.onPermissionResult = (id, granted, message) => {
    settle(id, { ok: granted === true, message: String(message ?? "") });
  };
  if (target) target.MultiHFAndroidCallbacks = callbacks;

  function callAsync(method, args = []) {
    if (!bridge || typeof bridge[method] !== "function") {
      return Promise.resolve({ ok: false, message: "Android file bridge is not available." });
    }
    const id = `multi-hf-${Date.now().toString(36)}-${nextId++}`;
    return new Promise((resolve) => {
      const safeTimeout = Number.isFinite(timeoutMs) ? Math.max(1, timeoutMs) : DEFAULT_BRIDGE_TIMEOUT_MS;
      const timer = setTimeout(() => {
        settle(id, { ok: false, message: "Android file bridge did not respond before the operation timed out." });
      }, safeTimeout);
      pending.set(id, { resolve, timer });
      try {
        bridge[method](...args, id);
      } catch (error) {
        settle(id, { ok: false, message: error?.message || String(error) });
      }
    });
  }

  return {
    available: Boolean(bridge),
    requestStoragePermission: () => callAsync("requestStoragePermission", [], "permission"),
    saveBase64: (fileName, mimeType, base64) => callAsync("saveBase64", [fileName, mimeType, base64]),
    saveUrl: (fileName, mimeType, url) => callAsync("saveUrl", [fileName, mimeType, url]),
    getLastCrashReport() {
      if (!bridge || typeof bridge.getLastCrashReport !== "function") return "";
      try { return String(bridge.getLastCrashReport() ?? ""); } catch { return ""; }
    },
    clearCrashReport() {
      if (!bridge || typeof bridge.clearCrashReport !== "function") return { ok: false, message: "Android crash reporting is not available." };
      try {
        const message = String(bridge.clearCrashReport() ?? "");
        return { ok: !message, message };
      } catch (error) { return { ok: false, message: error?.message || String(error) }; }
    },
    shareCrashReport() {
      if (!bridge || typeof bridge.shareCrashReport !== "function") return false;
      try { bridge.shareCrashReport(); return true; } catch { return false; }
    },
  };
}
