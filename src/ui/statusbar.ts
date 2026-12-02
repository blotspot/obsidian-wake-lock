import { setIcon } from "obsidian";
import { APP_DISPLAY_NAME } from "utils/constants";

interface StatusBarEventMap {
  click: Event;
}

class StatusBarEventTarget extends EventTarget {
  addEventListener<K extends keyof StatusBarEventMap>(
    type: K,
    listener: (ev: StatusBarEventMap[K]) => void,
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

export class WakeLockStatusBarItem extends StatusBarEventTarget {
  private el: HTMLElement;

  constructor(statusBarEl: HTMLElement) {
    super();
    this.el = statusBarEl;
    this.el.setAttribute("data-tooltip-position", "top");
    this.el.classList.add("mod-clickable");
    this.el.onClickEvent(() => {
      this.dispatchEvent(new Event("click"));
    });

    this.off();
  }

  setVisible(visible: boolean) {
    if (visible) this.el.show();
    else this.el.hide();
  }

  on() {
    setIcon(this.el, "monitor-check");
    this.el.ariaLabel = APP_DISPLAY_NAME + ": On";
  }

  off() {
    setIcon(this.el, "monitor");
    this.el.ariaLabel = APP_DISPLAY_NAME + ": Off";
  }

  disabled() {
    setIcon(this.el, "monitor-x");
    this.el.ariaLabel = APP_DISPLAY_NAME + ": Disabled";
  }
}
