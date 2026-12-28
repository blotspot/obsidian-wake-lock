import { vi } from "vitest";

/** Stubs `navigator.wakeLock`. Delete the property again after each test. */
export function installWakeLockApi(request: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: { request },
  });
}

export function createSentinel() {
  const sentinel = new EventTarget() as WakeLockSentinel;
  let released = false;
  const release = vi.fn(async () => {
    released = true;
    sentinel.dispatchEvent(new Event("release"));
  });

  Object.defineProperty(sentinel, "released", { get: () => released });
  Object.defineProperty(sentinel, "release", { value: release });
  Object.defineProperty(sentinel, "type", { value: "screen" });
  return { sentinel, release };
}
