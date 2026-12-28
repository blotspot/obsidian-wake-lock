import { Log } from "utils/helper";

interface WakeLockEventMap {
  request: Event;
  release: Event;
  error: Event;
}

class WakeLockEventTarget extends EventTarget {
  addEventListener<K extends keyof WakeLockEventMap>(
    type: K,
    listener: (ev: WakeLockEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions
  ): void;

  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean
  ) {
    super.addEventListener(type, callback, options);
  }
}

export class ScreenWakeLock extends WakeLockEventTarget {
  private sentinel: WakeLockSentinel | null = null;
  /** The request whose sentinel will be stored; any other request still in flight is outdated. */
  private pending: Promise<WakeLockSentinel> | null = null;

  public get active() {
    return this.sentinel !== null;
  }

  /**
   * Request a new WakeLockSentinel from the wake lock API and store it for later release.
   * Does nothing while a request is pending or a sentinel is active.
   */
  request = () => {
    if (this.pending !== null || (this.sentinel !== null && !this.sentinel.released)) return;

    Log.d("requesting...");

    const pending = navigator.wakeLock.request("screen");
    this.pending = pending;
    pending
      .then(async sentinel => {
        if (this.pending !== pending) {
          // Released in the meantime: nothing else references this sentinel, so it would stay locked.
          await sentinel.release();
          return;
        }
        this.pending = null;
        sentinel.addEventListener("release", this.onWakeLockReleased);
        this.sentinel = sentinel;
        this.dispatchEvent(new Event("request"));
      })
      .catch(err => {
        Log.e("Error requesting wake lock.", err);
        if (this.pending === pending) {
          this.pending = null;
          this.dispatchEvent(new Event("error"));
        }
      });
  };

  /**
   * Release currently active WakeLockSentinel and cancel a pending request.
   */
  release = async () => {
    this.pending = null;
    if (this.sentinel !== null && !this.sentinel.released) {
      return this.sentinel.release();
    }
  };

  private onWakeLockReleased = () => {
    Log.d("released!");
    this.sentinel = null;
    this.dispatchEvent(new Event("release"));
  };
}
