import { App, Component, debounce, Debouncer, MarkdownView, Plugin, WorkspaceWindow } from "obsidian";
import { Strategy, WakeLockPluginSettingsData } from "settings";
import { Log } from "utils/helper";
import { ScreenWakeLock } from "./wake-lock";

export abstract class LockStrategy {
  wakeLock: ScreenWakeLock;
  protected plugin: Plugin;
  protected typeName!: string;
  private attached = false;

  constructor(plugin: Plugin, wakeLock: ScreenWakeLock) {
    this.plugin = plugin;
    this.wakeLock = wakeLock;
  }

  get app(): App {
    return this.plugin.app;
  }

  attach() {
    if (!this.attached) {
      this.enableChangeWatchers();
      this.attached = true;
    }
  }

  detach() {
    if (this.attached) {
      this.disableChangeWatchers();
      this.attached = false;
    }
  }

  abstract enable(): void;

  abstract disable(): void;

  protected abstract enableChangeWatchers(): void;
  protected abstract disableChangeWatchers(): void;

  protected abstract allowRequest(): boolean;

  protected abstract requestWakeLock(): Debouncer<[], void>;
  protected abstract releaseWakeLock(): Promise<void>;
}

/**
 * Tests if `window.document` has focus.
 * NOTE: `window` is always the main editor since plugin is initialized here.
 * @returns true if main app window is in focus
 */
function isMainWindowFocused(): boolean {
  return window.document.hasFocus();
}

type FocusTarget = | "main" | "other";

function getFocusedTarget(app: App): FocusTarget {
  if (isMainWindowFocused()) return "main";
  return "other";
}

/** Tests if settings are open as a modal inside `win`, rather than in their own window. */
function hasSettingsModal(win: Window): boolean {
  // Without the parent, this would also match a sidebar button.
  return !!win.document.querySelector(".modal-container > .mod-settings");
}

interface WatchedWindow {
  /** Owns the window's listeners. */
  watcher: Component;
  /** True if the last focus event since watching began was a blur. */
  blurred: boolean;
}

/**
 * Always on, while the main window or a note pop-out has focus and doesn't show the settings modal.
 */
export class SimpleStrategy extends LockStrategy {
  /** The main window and all note pop-outs. */
  private windows = new Map<Window, WatchedWindow>();

  constructor(plugin: Plugin, wakeLock: ScreenWakeLock) {
    super(plugin, wakeLock);
    this.typeName = "SimpleStrategy";
  }

  enable(): void {
    this.attach();
    this.requestWakeLock();
  }

  disable() {
    this.detach();
    void this.releaseWakeLock();
  }

  protected requestWakeLock = debounce(() => {
    if (this.allowRequest()) {
      this.requestInternal();
    } else {
      Log.d(`Wake lock strategy ${this.typeName} does not allow requesting wake lock at this moment.`);
      void this.releaseWakeLock();
    }
  }, 100, true);

  protected requestInternal() {
    this.wakeLock.request();
  }

  protected async releaseWakeLock() {
    this.requestWakeLock.cancel();
    Log.d(`Wake lock release triggered by ${this.typeName}.`);
    await this.wakeLock.release();
  }

  protected enableChangeWatchers() {
    this.watchWindow(window);
    // Braces matter: iteration stops when the callback returns a truthy value.
    this.app.workspace.iterateAllLeaves(leaf => { this.watchWindow(leaf.getContainer().win); });
    this.plugin.registerEvent(this.app.workspace.on("window-open", this.onWindowOpen));
    this.plugin.registerEvent(this.app.workspace.on("window-close", this.onWindowClose));
  }

  protected disableChangeWatchers() {
    this.app.workspace.off("window-open", this.onWindowOpen);
    this.app.workspace.off("window-close", this.onWindowClose);
    [...this.windows.keys()].forEach(win => this.unwatchWindow(win));
  }

  protected allowRequest() {
    // The lock belongs to the main window, so the browser only grants it while that window is visible.
    return window.document.visibilityState === "visible"
      // hasFocus() alone is not enough: it stays true when an embed takes focus, which blurs the window,
      // and no further event fires when focus then leaves Obsidian.
      && [...this.windows].some(([win, { blurred }]) => !blurred && win.document.hasFocus() && !hasSettingsModal(win));
  }

  private watchWindow(win: Window) {
    if (this.windows.has(win)) return;
    const watcher = this.plugin.addChild(new Component());
    const watched: WatchedWindow = { watcher, blurred: false };
    watcher.registerDomEvent(win, "focus", () => {
      watched.blurred = false;
      this.onFocus();
    });
    watcher.registerDomEvent(win, "blur", () => {
      watched.blurred = true;
      this.onBlur();
    });
    if (win === window) watcher.registerDomEvent(window.document, "visibilitychange", this.onVisibilityChange);
    this.watchSettingsModal(win, watcher);
    this.windows.set(win, watched);
  }

  /** Focus events miss the settings modal (used on mobile, for example), because focus stays in the same window. */
  private watchSettingsModal(win: Window, watcher: Component) {
    let open = hasSettingsModal(win);
    const observer = new MutationObserver(() => {
      // Notices, menus and other modals also change the body. Reacting to them would restart the typing delay.
      if (hasSettingsModal(win) === open) return;
      open = !open;
      Log.d(`Settings modal ${open ? "opened" : "closed"}, testing wake lock strategy...`);
      this.requestWakeLock();
    });
    observer.observe(win.document.body, { childList: true });
    watcher.register(() => observer.disconnect());
  }

  private unwatchWindow(win: Window) {
    const watched = this.windows.get(win);
    if (!watched) return;
    this.plugin.removeChild(watched.watcher);
    this.windows.delete(win);
  }

  private onWindowOpen = (_: WorkspaceWindow, win: Window) => {
    this.watchWindow(win);
  };

  private onWindowClose = (_: WorkspaceWindow, win: Window) => {
    Log.d("Note window closed, testing wake lock strategy...");
    this.unwatchWindow(win);
    this.requestWakeLock();
  };

  private onVisibilityChange = () => {
    if (window.document.visibilityState === "visible") {
      Log.d(`Window(${getFocusedTarget(this.app)}) focused. Document is visible, testing wake lock strategy...`);
      this.requestWakeLock();
    } else {
      Log.d(`Window(${getFocusedTarget(this.app)}) focused. Document is hidden.`);
      void this.releaseWakeLock();
    }
  };

  private onFocus = () => {
    Log.d(`Window(${getFocusedTarget(this.app)}) focused, testing wake lock strategy...`);
    this.requestWakeLock();
  }

  private onBlur = () => {
    Log.d(`Window lost focus. (new target: Window(${getFocusedTarget(this.app)})`);
    if (this.windows.size > 1) {
      // Focus may be moving to another note window, so let the debounced check decide.
      this.requestWakeLock();
    } else {
      void this.releaseWakeLock();
    }
  }
}

/**
 * Extended logic for SimpleStrategy:
 * 
 * Only activates when the front matter key "cook-mode" is set to true in active file.
 */
export class FrontmatterStrategy extends SimpleStrategy {

  constructor(plugin: Plugin, wakeLock: ScreenWakeLock) {
    super(plugin, wakeLock);
    this.typeName = "FrontmatterStrategy";
  }

  protected enableChangeWatchers(): void {
    super.enableChangeWatchers();
    this.plugin.registerEvent(this.app.metadataCache.on("changed", this.onMetadataCacheChange));
    this.plugin.registerEvent(this.app.workspace.on("active-leaf-change", this.onActiveLeafChange));
  }

  protected disableChangeWatchers(): void {
    super.disableChangeWatchers();
    this.app.metadataCache.off("changed", this.onMetadataCacheChange);
    this.app.workspace.off("active-leaf-change", this.onActiveLeafChange);
  }

  protected allowRequest() {
    const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
    if (file && super.allowRequest()) {
      const cookMode = this.app.metadataCache.getFileCache(file)?.frontmatter?.["cook-mode"] as boolean | string | undefined;
      return cookMode === true || (typeof cookMode === "string" && cookMode.toLowerCase() === "true");
    }
    return false;
  }

  private onMetadataCacheChange = () => {
    Log.d(`Window(${getFocusedTarget(this.app)}) focused. Metadata cache changed, testing wake lock strategy...`);
    this.requestWakeLock();
  }

  private onActiveLeafChange = () => {
    Log.d(`Window(${getFocusedTarget(this.app)}) focused. Active leaf changed, testing wake lock strategy...`);
    this.requestWakeLock();
  }
}

/**
 * Extended logic for SimpleStrategy:
 * 
 * Only activates when editor is in focus.
 */
export class ActiveEditorViewStrategy extends SimpleStrategy {

  constructor(plugin: Plugin, wakeLock: ScreenWakeLock) {
    super(plugin, wakeLock);
    this.typeName = "ActiveEditorViewStrategy";
  }

  protected enableChangeWatchers() {
    super.enableChangeWatchers();
    this.plugin.registerEvent(this.app.workspace.on("active-leaf-change", this.onActiveLeafChange));
  }

  protected disableChangeWatchers() {
    super.disableChangeWatchers();
    this.app.workspace.off("active-leaf-change", this.onActiveLeafChange);
  }

  protected allowRequest() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return !!view && super.allowRequest();
  }

  private onActiveLeafChange = () => {
    Log.d(`Window(${getFocusedTarget(this.app)}) focused. Active leaf changed, testing wake lock strategy...`);
    this.requestWakeLock();
  }
}

/**
 * Extended logic for ActiveEditorViewStrategy:
 * 
 * Activates after x seconds of typing inactivity. Only when editor is in focus.
 */
export class EditorTypingStrategy extends ActiveEditorViewStrategy {
  private delayedRequest;
  private delayedRequestStarted = false;

  constructor(plugin: Plugin, wakeLock: ScreenWakeLock, delay: number) {
    super(plugin, wakeLock);
    this.typeName = "EditorTypingStrategy";

    this.delayedRequest = debounce(() => { this.wakeLock.request() }, delay * 1000, true);
    this.wakeLock.addEventListener("request", () => this.delayedRequestStarted = false);
  }

  protected enableChangeWatchers() {
    super.enableChangeWatchers();
    this.plugin.registerEvent(this.app.workspace.on("editor-change", this.onEditorChange));
  }

  protected disableChangeWatchers() {
    super.disableChangeWatchers();
    this.app.workspace.off("editor-change", this.onEditorChange);
  }

  protected requestInternal() {
    void this.releaseWakeLock()
    if (!this.delayedRequestStarted) {
      this.delayedRequestStarted = true;
      this.delayedRequest();
    }
  }

  protected async releaseWakeLock() {
    this.delayedRequest.cancel();
    this.delayedRequestStarted = false;
    await super.releaseWakeLock();
  }

  private onEditorChange = () => {
    Log.d(`Window(${getFocusedTarget(this.app)}) focused. Editor changed, testing wake lock strategy...`);
    this.requestWakeLock();
  }
}

/** Factory for lock strategies. */
export function createLockStrategy(plugin: Plugin, strategy: Strategy, wakeLock: ScreenWakeLock, settings: WakeLockPluginSettingsData): LockStrategy {
  switch (strategy) {
    case Strategy.Always:
      return new SimpleStrategy(plugin, wakeLock);
    case Strategy.EditorActive:
      return new ActiveEditorViewStrategy(plugin, wakeLock);
    case Strategy.EditorTyping:
      return new EditorTypingStrategy(plugin, wakeLock, settings.wakeLockDelay);
    case Strategy.Frontmatter:
      return new FrontmatterStrategy(plugin, wakeLock);
  }
}