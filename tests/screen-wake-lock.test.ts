import { afterEach, describe, expect, it, vi } from "vitest";
import { ScreenWakeLock } from "../src/commands/wake-lock";

function installWakeLockApi(request: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: { request },
  });
}

function createSentinel() {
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

afterEach(() => {
  Reflect.deleteProperty(navigator, "wakeLock");
});

describe("ScreenWakeLock", () => {
  it("requests once while active and clears its state when released", async () => {
    const { sentinel, release } = createSentinel();
    const request = vi.fn().mockResolvedValue(sentinel);
    installWakeLockApi(request);
    const wakeLock = new ScreenWakeLock();
    const onRequest = vi.fn();
    const onRelease = vi.fn();
    wakeLock.addEventListener("request", onRequest);
    wakeLock.addEventListener("release", onRelease);

    wakeLock.request();
    await vi.waitFor(() => expect(wakeLock.active).toBe(true));
    wakeLock.request();

    expect(request).toHaveBeenCalledTimes(1);
    expect(onRequest).toHaveBeenCalledTimes(1);

    await wakeLock.release();

    expect(release).toHaveBeenCalledOnce();
    expect(wakeLock.active).toBe(false);
    expect(onRelease).toHaveBeenCalledOnce();
  });

  it("emits an error when the browser rejects a request", async () => {
    const request = vi.fn().mockRejectedValue(new Error("not available"));
    installWakeLockApi(request);
    const wakeLock = new ScreenWakeLock();
    const onError = vi.fn();
    wakeLock.addEventListener("error", onError);

    wakeLock.request();

    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(wakeLock.active).toBe(false);
  });
});