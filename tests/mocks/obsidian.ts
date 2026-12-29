import type { App, PluginManifest } from "obsidian";
import { vi } from "vitest";

export const Notice = vi.fn();

export function addIcon() { }

export function setIcon() { }

/** Like Obsidian, unloads children first, then its own listeners, and ignores removing an unknown child. */
export class Component {
  private loaded = false;
  private children: Component[] = [];
  private cleanups: (() => void)[] = [];

  load() {
    this.loaded = true;
    this.children.forEach(child => child.load());
  }

  onunload() { }

  unload() {
    if (!this.loaded) return;
    this.loaded = false;
    this.children.splice(0).forEach(child => child.unload());
    this.cleanups.splice(0).forEach(cleanup => cleanup());
    this.onunload();
  }

  addChild(child: Component) {
    this.children.push(child);
    if (this.loaded) child.load();
    return child;
  }

  removeChild(child: Component) {
    const index = this.children.indexOf(child);
    if (index !== -1) {
      this.children.splice(index, 1);
      child.unload();
    }
    return child;
  }

  register(cleanup: () => void) {
    this.cleanups.push(cleanup);
  }

  registerEvent() { }

  registerDomEvent(target: EventTarget, type: string, listener: EventListener) {
    target.addEventListener(type, listener);
    this.cleanups.push(() => target.removeEventListener(type, listener));
  }
}

/** Unlike in Obsidian, `load()` doesn't call `onload()`, so tests can await it themselves. */
export class Plugin extends Component {
  constructor(public app: App, public manifest: PluginManifest) {
    super();
  }

  addCommand() { }

  addRibbonIcon() { }

  addSettingTab() { }

  addStatusBarItem() {
    return Object.assign(document.createElement("div"), {
      onClickEvent: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
    });
  }

  async loadData() {
    return null;
  }

  async saveData() { }
}

export class MarkdownView { }

export class PluginSettingTab {
  containerEl = document.createElement("div");

  constructor(public app: App) { }

  update() { }

  refreshDomState() { }
}

export class ExtraButtonComponent { }

export const Platform = { isDesktop: true };

export function debounce(callback: (...args: never[]) => void, timeout: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const debounced = (...args: never[]) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      callback(...args);
    }, timeout);
  };
  debounced.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return debounced;
}