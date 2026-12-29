import { ActiveEditorViewStrategy, EditorTypingStrategy, FrontmatterStrategy, SimpleStrategy } from "commands/lock-strategy";
import { ScreenWakeLock } from "commands/wake-lock";
import { Component, type MarkdownView, type Plugin, type WorkspaceLeaf } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSentinel, installWakeLockApi } from "./mocks/wake-lock";

type Handler = (...args: unknown[]) => void;

const loadedPlugins: Plugin[] = [];

function createEventSource() {
  const handlers = new Map<string, Set<Handler>>();
  return {
    on: vi.fn((event: string, handler: Handler) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
      return { event };
    }),
    off: vi.fn((event: string, handler: Handler) => handlers.get(event)?.delete(handler)),
    emit: (event: string, ...args: unknown[]) => {
      [...(handlers.get(event) ?? [])].forEach(handler => handler(...args));
    },
  };
}

function createEnvironment() {
  let activeView: MarkdownView | null = null;
  let frontmatter: Record<string, unknown> | undefined;
  let focusedWindow: Window | null = window;
  const popouts = new Set<Window>();
  let wakeLockActive = false;

  Object.defineProperty(document, "hasFocus", {
    configurable: true,
    value: () => focusedWindow === window,
  });

  const { emit: emitWorkspace, ...workspaceEvents } = createEventSource();
  const { on, off } = createEventSource();
  const workspace = {
    ...workspaceEvents,
    getActiveViewOfType: vi.fn(() => activeView),
    /** Like Obsidian, stops when the callback returns a truthy value. */
    iterateAllLeaves: vi.fn((callback: (leaf: WorkspaceLeaf) => unknown) => {
      [window, window, ...popouts].some(win => callback({ getContainer: () => ({ win }) } as unknown as WorkspaceLeaf));
    }),
  };
  const metadataCache = {
    on,
    off,
    getFileCache: vi.fn(() => frontmatter ? { frontmatter } : undefined),
  };
  const plugin = Object.assign(new Component(), { app: { workspace, metadataCache } }) as unknown as Plugin;
  plugin.load();
  loadedPlugins.push(plugin);
  const wakeLock = {
    addEventListener: vi.fn(),
    get active() {
      return wakeLockActive;
    },
    request: vi.fn(() => {
      wakeLockActive = true;
    }),
    release: vi.fn(async () => {
      wakeLockActive = false;
    }),
  } as unknown as ScreenWakeLock;

  return {
    plugin,
    wakeLock,
    setFocused(value: boolean) {
      focusedWindow = value ? window : null;
    },
    setActiveView(value: boolean) {
      activeView = value ? ({ file: {} } as unknown as MarkdownView) : null;
    },
    setFrontmatter(value: Record<string, unknown> | undefined) {
      frontmatter = value;
    },
    emitWorkspace,
    /** Adds a note pop-out without announcing it, as if it had been opened before the strategy was enabled. */
    addPopout() {
      const popout = new EventTarget() as Window;
      const popoutDocument = document.implementation.createHTMLDocument();
      popoutDocument.hasFocus = () => focusedWindow === popout;
      Object.defineProperty(popout, "document", { value: popoutDocument });
      popouts.add(popout);
      return popout;
    },
    openPopout() {
      const popout = this.addPopout();
      emitWorkspace("window-open", {}, popout);
      return popout;
    },
    closePopout(popout: Window) {
      popouts.delete(popout);
      emitWorkspace("window-close", { win: null }, popout);
    },
    /** Moves focus to `target`, or out of all note windows when it is null. */
    moveFocus(target: Window | null, order: "blur first" | "focus first" = "blur first") {
      const previous = focusedWindow;
      if (order === "focus first") {
        focusedWindow = target;
        target?.dispatchEvent(new Event("focus"));
        previous?.dispatchEvent(new Event("blur"));
      } else {
        focusedWindow = null;
        previous?.dispatchEvent(new Event("blur"));
        focusedWindow = target;
        target?.dispatchEvent(new Event("focus"));
      }
    },
  };
}

type Environment = ReturnType<typeof createEnvironment>;

const createStrategy = {
  "Always on": ({ plugin, wakeLock }: Environment) => new SimpleStrategy(plugin, wakeLock),
  "Frontmatter": ({ plugin, wakeLock }: Environment) => new FrontmatterStrategy(plugin, wakeLock),
  "Editor focus": ({ plugin, wakeLock }: Environment) => new ActiveEditorViewStrategy(plugin, wakeLock),
  "Editor typing": ({ plugin, wakeLock }: Environment) => new EditorTypingStrategy(plugin, wakeLock, 0.5),
};
type StrategyName = keyof typeof createStrategy;

function setVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
}

/**
 * Adds an element with one child to the body of `win`, and lets mutation observers run.
 * @returns a function that removes the element again
 */
async function addToBody(className: string, childClassName: string, win: Window = window) {
  const element = win.document.createElement("div");
  element.className = className;
  element.appendChild(win.document.createElement("div")).className = childClassName;
  win.document.body.appendChild(element);
  await vi.advanceTimersByTimeAsync(0);
  return async () => {
    element.remove();
    await vi.advanceTimersByTimeAsync(0);
  };
}

/** Opens settings as a modal in `win`, like Obsidian does on mobile. */
const openSettings = (win?: Window) => addToBody("modal-container", "modal mod-settings", win);

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility("visible");
});

afterEach(() => {
  loadedPlugins.splice(0).forEach(plugin => plugin.unload());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "wakeLock");
});

describe("lock strategies", () => {
  it("requests a simple wake lock only while the app is focused", async () => {
    const environment = createEnvironment();
    const strategy = new SimpleStrategy(environment.plugin, environment.wakeLock);
    environment.setFocused(false);
    strategy.enable();

    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).not.toHaveBeenCalled();

    environment.setFocused(true);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it.each([true, "true", "TRUE"])("allows frontmatter cook-mode value %s", async value => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    environment.setFrontmatter({ "cook-mode": value });
    const strategy = new FrontmatterStrategy(environment.plugin, environment.wakeLock);
    strategy.enable();

    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it("does not request a frontmatter lock when cook-mode is false", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    environment.setFrontmatter({ "cook-mode": false });
    const strategy = new FrontmatterStrategy(environment.plugin, environment.wakeLock);
    strategy.enable();

    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).not.toHaveBeenCalled();
  });

  it("requests a frontmatter lock when switching to a cook-mode note", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    const strategy = new FrontmatterStrategy(environment.plugin, environment.wakeLock);
    strategy.enable();
    await vi.advanceTimersByTimeAsync(100);

    environment.setFrontmatter({ "cook-mode": true });
    environment.emitWorkspace("active-leaf-change");
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it("releases a frontmatter lock when leaving a cook-mode note and stops watching once disabled", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    environment.setFrontmatter({ "cook-mode": true });
    const strategy = new FrontmatterStrategy(environment.plugin, environment.wakeLock);
    strategy.enable();
    await vi.advanceTimersByTimeAsync(100);

    environment.setFrontmatter(undefined);
    environment.emitWorkspace("active-leaf-change");
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.release).toHaveBeenCalled();
    expect(environment.wakeLock.active).toBe(false);

    strategy.disable();
    environment.setFrontmatter({ "cook-mode": true });
    environment.emitWorkspace("active-leaf-change");
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it("requires an active Markdown view for the editor strategy", async () => {
    const environment = createEnvironment();
    const strategy = new ActiveEditorViewStrategy(environment.plugin, environment.wakeLock);
    strategy.enable();

    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).not.toHaveBeenCalled();

    environment.setActiveView(true);
    environment.emitWorkspace("active-leaf-change");
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it("waits for the configured typing inactivity delay", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    const strategy = new EditorTypingStrategy(environment.plugin, environment.wakeLock, 0.5);
    strategy.enable();

    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(499);
    expect(environment.wakeLock.request).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it("releases a lock that is granted after the window lost focus", async () => {
    const environment = createEnvironment();
    const { sentinel, release } = createSentinel();
    let grant!: (sentinel: WakeLockSentinel) => void;
    installWakeLockApi(vi.fn(() => new Promise<WakeLockSentinel>(resolve => { grant = resolve; })));
    const strategy = new SimpleStrategy(environment.plugin, new ScreenWakeLock());
    strategy.enable();
    await vi.advanceTimersByTimeAsync(100);

    window.dispatchEvent(new Event("blur"));
    grant(sentinel);
    await vi.advanceTimersByTimeAsync(0);

    expect(release).toHaveBeenCalledOnce();
    strategy.disable();
  });

  it("cancels a pending typing request when typing resumes and holds a lock after the next delay", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    const outdated = createSentinel();
    const current = createSentinel();
    const grants: ((sentinel: WakeLockSentinel) => void)[] = [];
    installWakeLockApi(vi.fn(() => new Promise<WakeLockSentinel>(resolve => grants.push(resolve))));
    const wakeLock = new ScreenWakeLock();
    const strategy = new EditorTypingStrategy(environment.plugin, wakeLock, 0.5);
    strategy.enable();
    await vi.advanceTimersByTimeAsync(600);
    expect(grants).toHaveLength(1);

    environment.emitWorkspace("editor-change");
    await vi.advanceTimersByTimeAsync(100);
    grants[0]?.(outdated.sentinel);
    await vi.advanceTimersByTimeAsync(0);
    expect(outdated.release).toHaveBeenCalledOnce();
    expect(wakeLock.active).toBe(false);

    await vi.advanceTimersByTimeAsync(500);
    grants[1]?.(current.sentinel);
    await vi.advanceTimersByTimeAsync(0);
    expect(wakeLock.active).toBe(true);
    strategy.disable();
  });
});

describe("note pop-outs", () => {
  it.each(Object.keys(createStrategy) as StrategyName[])("%s requests a lock while a pop-out has focus", async name => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    environment.setFrontmatter({ "cook-mode": true });
    environment.setFocused(false);
    createStrategy[name](environment).enable();
    await vi.advanceTimersByTimeAsync(600);
    expect(environment.wakeLock.request).not.toHaveBeenCalled();

    environment.moveFocus(environment.openPopout());
    await vi.advanceTimersByTimeAsync(600);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it.each<[StrategyName, string, boolean]>([
    ["Frontmatter", "a note without cook-mode", true],
    ["Editor focus", "a view that is not Markdown", false],
    ["Editor typing", "a view that is not Markdown", false],
  ])("%s does not request a lock for %s in a focused pop-out", async (name, _content, isMarkdown) => {
    const environment = createEnvironment();
    environment.setActiveView(isMarkdown);
    createStrategy[name](environment).enable();

    environment.moveFocus(environment.openPopout());
    await vi.advanceTimersByTimeAsync(600);

    expect(environment.wakeLock.request).not.toHaveBeenCalled();
  });

  it("releases the lock within 100 ms when no note window has focus", async () => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    environment.moveFocus(environment.openPopout());
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    environment.moveFocus(null);
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.active).toBe(false);
  });

  it.each(["blur first", "focus first"] as const)("keeps the lock when focus moves between note windows, %s", async order => {
    const environment = createEnvironment();
    const { sentinel, release } = createSentinel();
    const request = vi.fn(async () => sentinel);
    installWakeLockApi(request);
    const strategy = new SimpleStrategy(environment.plugin, new ScreenWakeLock());
    strategy.enable();
    await vi.advanceTimersByTimeAsync(100);
    const popout = environment.openPopout();

    for (const target of [popout, window]) {
      environment.moveFocus(target, order);
      await vi.advanceTimersByTimeAsync(200);
    }

    expect(release).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
  });

  it("watches a pop-out that was opened before the strategy was enabled, also after a strategy switch", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    environment.setFrontmatter({ "cook-mode": true });
    environment.setFocused(false);
    const popout = environment.addPopout();
    const first = createStrategy["Always on"](environment);
    first.enable();

    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).toHaveBeenCalledOnce();

    first.disable();
    createStrategy["Frontmatter"](environment).enable();
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).toHaveBeenCalledTimes(2);

    environment.moveFocus(null);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);

    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).toHaveBeenCalledTimes(3);
  });

  it.each(["main window", "pop-out"])("holds no lock while an embed in the %s has focus", async location => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = environment.openPopout();
    const win = location === "pop-out" ? popout : window;
    environment.moveFocus(win);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    // The window gets a blur, but its document still reports focus.
    const activeElement = vi.spyOn(win.document, "activeElement", "get").mockReturnValue(document.createElement("iframe"));
    win.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);

    activeElement.mockRestore();
    win.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);
  });

  it.each([
    ["main window", "without a pop-out"],
    ["main window", "with a pop-out open"],
    ["pop-out", "with a pop-out open"],
  ])("holds the lock while a canvas card in the %s is edited, %s", async (location, popouts) => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = popouts === "with a pop-out open" ? environment.openPopout() : window;
    const win = location === "pop-out" ? popout : window;
    environment.moveFocus(win);
    await vi.advanceTimersByTimeAsync(100);

    // Obsidian edits cards in its own iframe and relays that iframe's focus and blur to the window.
    vi.spyOn(win.document, "activeElement", "get").mockReturnValue(document.createElement("iframe"));
    win.dispatchEvent(new Event("blur"));
    win.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    win.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);
  });

  it.each(["the same strategy", "another strategy"])("forgets a blur when disabled and %s is enabled", async next => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    const first = createStrategy["Always on"](environment);
    first.enable();
    await vi.advanceTimersByTimeAsync(100);
    environment.moveFocus(null);
    first.disable();
    environment.moveFocus(window);
    expect(environment.wakeLock.active).toBe(false);

    (next === "the same strategy" ? first : createStrategy["Editor focus"](environment)).enable();
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.active).toBe(true);
  });

  it("keeps the lock when the focused pop-out is closed and the main window gets focus", async () => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = environment.openPopout();
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);

    environment.closePopout(popout);
    await vi.advanceTimersByTimeAsync(10);
    environment.moveFocus(window);
    await vi.advanceTimersByTimeAsync(200);

    expect(environment.wakeLock.active).toBe(true);
    expect(environment.wakeLock.release).not.toHaveBeenCalled();
  });

  it("releases the lock when the focused pop-out is closed and no note window gets focus", async () => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = environment.openPopout();
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    environment.closePopout(popout);
    environment.moveFocus(null);
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.active).toBe(false);
  });

  it.each(["disable", "window-close"])("ignores events of a pop-out after %s", async reason => {
    const environment = createEnvironment();
    const strategy = createStrategy["Always on"](environment);
    strategy.enable();
    const popout = environment.openPopout();
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).toHaveBeenCalledOnce();

    if (reason === "disable") strategy.disable();
    else environment.closePopout(popout);
    await vi.advanceTimersByTimeAsync(100);
    vi.mocked(environment.wakeLock.release).mockClear();
    popout.dispatchEvent(new Event("focus"));
    popout.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
    expect(environment.wakeLock.release).not.toHaveBeenCalled();
  });

  it("ignores a pop-out that closes after disable", async () => {
    const environment = createEnvironment();
    const strategy = createStrategy["Always on"](environment);
    strategy.enable();
    const popout = environment.openPopout();
    await vi.advanceTimersByTimeAsync(100);
    strategy.disable();
    vi.mocked(environment.wakeLock.request).mockClear();
    vi.mocked(environment.wakeLock.release).mockClear();

    environment.closePopout(popout);
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).not.toHaveBeenCalled();
    expect(environment.wakeLock.release).not.toHaveBeenCalled();
  });

  it("restarts the Editor typing delay when an unfocused pop-out closes", async () => {
    const environment = createEnvironment();
    environment.setActiveView(true);
    createStrategy["Editor typing"](environment).enable();
    const popout = environment.openPopout();
    await vi.advanceTimersByTimeAsync(600);
    expect(environment.wakeLock.active).toBe(true);

    environment.closePopout(popout);
    await vi.advanceTimersByTimeAsync(599);
    expect(environment.wakeLock.active).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(environment.wakeLock.active).toBe(true);
  });

  it("holds no lock while the main window is hidden, even if a pop-out has focus", async () => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = environment.openPopout();
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(environment.wakeLock.active).toBe(false);
    popout.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);
  });

  it("watches each window once and removes every watcher when disabled", () => {
    const environment = createEnvironment();
    const addChild = vi.spyOn(environment.plugin, "addChild");
    const removeChild = vi.spyOn(environment.plugin, "removeChild");
    const popout = environment.addPopout();

    for (const name of Object.keys(createStrategy) as StrategyName[]) {
      const strategy = createStrategy[name](environment);
      strategy.enable();
      strategy.enable();
      environment.emitWorkspace("window-open", {}, popout);
      expect(addChild).toHaveBeenCalledTimes(2);

      strategy.disable();
      environment.emitWorkspace("window-open", {}, popout);
      expect(addChild).toHaveBeenCalledTimes(2);
      const watchers = addChild.mock.calls.flat();
      const removed = removeChild.mock.calls.flat();
      expect(watchers.every(watcher => removed.includes(watcher))).toBe(true);
      addChild.mockClear();
      removeChild.mockClear();
    }
  });

  it("can be disabled from onunload, after the plugin has unloaded its children", async () => {
    const environment = createEnvironment();
    const strategy = createStrategy["Always on"](environment);
    strategy.enable();
    const popout = environment.openPopout();
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    environment.plugin.onunload = () => strategy.disable();
    environment.plugin.unload();
    expect(environment.wakeLock.active).toBe(false);

    environment.moveFocus(window);
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });
});

describe("settings modal", () => {
  const strategyNames = Object.keys(createStrategy) as StrategyName[];

  function createCookModeEnvironment() {
    const environment = createEnvironment();
    environment.setActiveView(true);
    environment.setFrontmatter({ "cook-mode": true });
    return environment;
  }

  it.each(strategyNames)("%s releases the lock while settings are open", async name => {
    const environment = createCookModeEnvironment();
    createStrategy[name](environment).enable();
    await vi.advanceTimersByTimeAsync(600);
    expect(environment.wakeLock.active).toBe(true);

    const closeSettings = await openSettings();
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(environment.wakeLock.active).toBe(false);

    await closeSettings();
    await vi.advanceTimersByTimeAsync(name === "Editor typing" ? 599 : 99);
    expect(environment.wakeLock.active).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(environment.wakeLock.active).toBe(true);
  });

  it.each(strategyNames)("%s waits for settings to close when enabled while they are open", async name => {
    const environment = createCookModeEnvironment();
    const closeSettings = await openSettings();
    createStrategy[name](environment).enable();
    await vi.advanceTimersByTimeAsync(600);
    expect(environment.wakeLock.request).not.toHaveBeenCalled();

    await closeSettings();
    await vi.advanceTimersByTimeAsync(600);

    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it.each([
    ["a notice", "notice-container", "notice"],
    ["another modal", "modal-container", "modal"],
    ["a settings button outside a modal", "sidebar", "mod-settings"],
  ])("ignores %s", async (_element, className, childClassName) => {
    const environment = createCookModeEnvironment();
    createStrategy["Editor typing"](environment).enable();
    await vi.advanceTimersByTimeAsync(300);

    const removeDuringDelay = await addToBody(className, childClassName);
    await removeDuringDelay();
    await vi.advanceTimersByTimeAsync(300);
    expect(environment.wakeLock.active).toBe(true);

    vi.mocked(environment.wakeLock.release).mockClear();
    const removeWhileLocked = await addToBody(className, childClassName);
    await vi.advanceTimersByTimeAsync(600);
    await removeWhileLocked();
    await vi.advanceTimersByTimeAsync(600);

    expect(environment.wakeLock.release).not.toHaveBeenCalled();
    expect(environment.wakeLock.request).toHaveBeenCalledOnce();
  });

  it("releases the lock while settings are open in the focused pop-out", async () => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = environment.openPopout();
    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);

    const closeSettings = await openSettings(popout);
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);

    await closeSettings();
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(true);
  });

  it("holds the lock for a focused pop-out while settings are open in the main window", async () => {
    const environment = createEnvironment();
    createStrategy["Always on"](environment).enable();
    const popout = environment.openPopout();
    await openSettings();
    await vi.advanceTimersByTimeAsync(100);
    expect(environment.wakeLock.active).toBe(false);

    environment.moveFocus(popout);
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.active).toBe(true);
  });

  it.each(["main window", "pop-out"])("ignores settings in the %s after disable", async location => {
    const environment = createEnvironment();
    const strategy = createStrategy["Always on"](environment);
    strategy.enable();
    const win = location === "pop-out" ? environment.openPopout() : window;
    environment.moveFocus(win);
    await vi.advanceTimersByTimeAsync(100);
    strategy.disable();
    vi.mocked(environment.wakeLock.request).mockClear();
    vi.mocked(environment.wakeLock.release).mockClear();

    const closeSettings = await openSettings(win);
    await vi.advanceTimersByTimeAsync(100);
    await closeSettings();
    await vi.advanceTimersByTimeAsync(100);

    expect(environment.wakeLock.request).not.toHaveBeenCalled();
    expect(environment.wakeLock.release).not.toHaveBeenCalled();
  });
});
