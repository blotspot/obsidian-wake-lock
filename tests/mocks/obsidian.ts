import type { App, PluginManifest } from "obsidian";
import { vi } from "vitest";

export const Notice = vi.fn();

export function addIcon() { }

export function setIcon() { }

export class Plugin {
  constructor(public app: App, public manifest: PluginManifest) { }

  onunload() { }

  /** Like Obsidian, runs `onunload()` even when called from inside `onload()`. */
  unload() {
    this.onunload();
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

  registerEvent() { }

  registerDomEvent() { }
}

export class MarkdownView { }

export class PluginSettingTab { }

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