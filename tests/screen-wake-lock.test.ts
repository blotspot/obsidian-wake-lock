import { ScreenWakeLock } from "commands/wake-lock";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSentinel, installWakeLockApi } from "./mocks/wake-lock";

afterEach(() => {
  Reflect.deleteProperty(navigator, "wakeLock");
});

/** Installs a wake lock API whose requests stay pending until settled by index. */
function installPendingRequests() {
  const pending: { resolve: (sentinel: WakeLockSentinel) => void; reject: (reason: Error) => void }[] = [];
  const request = vi.fn(() => new Promise<WakeLockSentinel>((resolve, reject) => pending.push({ resolve, reject })));
  installWakeLockApi(request);
  return { request, pending };
}

function createWakeLock() {
  const wakeLock = new ScreenWakeLock();
  const onRequest = vi.fn();
  const onRelease = vi.fn();
  const onError = vi.fn();
  wakeLock.addEventListener("request", onRequest);
  wakeLock.addEventListener("release", onRelease);
  wakeLock.addEventListener("error", onError);
  return { wakeLock, onRequest, onRelease, onError };
}

/** Lets all promise callbacks run, and Node report rejections nobody handled. */
const settle = () => new Promise(resolve => setTimeout(resolve));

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

  it("requests again after a rejected request", async () => {
    const { request, pending } = installPendingRequests();
    const { wakeLock } = createWakeLock();

    wakeLock.request();
    pending[0]?.reject(new Error("not available"));
    await settle();
    wakeLock.request();
    pending[1]?.resolve(createSentinel().sentinel);
    await settle();

    expect(request).toHaveBeenCalledTimes(2);
    expect(wakeLock.active).toBe(true);
  });

  it("requests again after the browser released the lock by itself", async () => {
    const { pending } = installPendingRequests();
    const { wakeLock, onRelease } = createWakeLock();
    const first = createSentinel();

    wakeLock.request();
    pending[0]?.resolve(first.sentinel);
    await settle();
    await first.sentinel.release();

    expect(wakeLock.active).toBe(false);
    expect(onRelease).toHaveBeenCalledOnce();

    wakeLock.request();
    pending[1]?.resolve(createSentinel().sentinel);
    await settle();

    expect(wakeLock.active).toBe(true);
  });

  it("releases a lock that is granted after release was called", async () => {
    const { pending } = installPendingRequests();
    const { wakeLock, onRequest } = createWakeLock();
    const { sentinel, release } = createSentinel();

    wakeLock.request();
    await wakeLock.release();
    pending[0]?.resolve(sentinel);
    await settle();

    expect(release).toHaveBeenCalledOnce();
    expect(wakeLock.active).toBe(false);
    expect(onRequest).not.toHaveBeenCalled();
  });

  it("shares one browser request between repeated requests", async () => {
    const { request, pending } = installPendingRequests();
    const { wakeLock, onRequest } = createWakeLock();

    wakeLock.request();
    wakeLock.request();
    pending.forEach(({ resolve }) => resolve(createSentinel().sentinel));
    await settle();

    expect(request).toHaveBeenCalledOnce();
    expect(onRequest).toHaveBeenCalledOnce();
  });

  it("keeps the newest lock when an outdated request resolves last", async () => {
    const { pending } = installPendingRequests();
    const { wakeLock, onRelease } = createWakeLock();
    const first = createSentinel();
    const second = createSentinel();

    wakeLock.request();
    await wakeLock.release();
    wakeLock.request();
    pending[1]?.resolve(second.sentinel);
    await settle();
    pending[0]?.resolve(first.sentinel);
    await settle();

    expect(first.release).toHaveBeenCalledOnce();
    expect(second.release).not.toHaveBeenCalled();
    expect(wakeLock.active).toBe(true);
    expect(onRelease).not.toHaveBeenCalled();
  });

  it("emits nothing when an outdated request or its release is rejected", async () => {
    const { pending } = installPendingRequests();
    const { wakeLock, onRequest, onRelease, onError } = createWakeLock();
    const { sentinel, release } = createSentinel();
    release.mockRejectedValue(new Error("release failed"));

    wakeLock.request();
    await wakeLock.release();
    wakeLock.request();
    await wakeLock.release();
    pending[0]?.reject(new Error("not available"));
    pending[1]?.resolve(sentinel);
    await settle();

    expect(release).toHaveBeenCalledOnce();
    expect(onRequest).not.toHaveBeenCalled();
    expect(onRelease).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});
