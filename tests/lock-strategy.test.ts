import { ActiveEditorViewStrategy, EditorTypingStrategy, FrontmatterStrategy, SimpleStrategy } from "commands/lock-strategy";
import { ScreenWakeLock } from "commands/wake-lock";
import type { MarkdownView, Plugin } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSentinel, installWakeLockApi } from "./mocks/wake-lock";

function createEnvironment() {
  const handlers = new Map<string, () => void>();
  let activeView: MarkdownView | null = null;
  let frontmatter: Record<string, unknown> | undefined;
  let focused = true;
  let wakeLockActive = false;

  Object.defineProperty(document, "hasFocus", {
    configurable: true,
    value: () => focused,
  });

  const workspace = {
    on: vi.fn((event: string, handler: () => void) => {
      handlers.set(event, handler);
      return { event };
    }),
    off: vi.fn((event: string) => handlers.delete(event)),
    getActiveViewOfType: vi.fn(() => activeView),
  };
  const metadataCache = {
    on: vi.fn((event: string, handler: () => void) => {
      handlers.set(event, handler);
      return { event };
    }),
    off: vi.fn((event: string) => handlers.delete(event)),
    getFileCache: vi.fn(() => frontmatter ? { frontmatter } : undefined),
  };
  const plugin = {
    app: { workspace, metadataCache },
    registerDomEvent: vi.fn((target: EventTarget, event: string, handler: EventListener) => {
      target.addEventListener(event, handler);
    }),
    registerEvent: vi.fn(),
  } as unknown as Plugin;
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
      focused = value;
    },
    setActiveView(value: boolean) {
      activeView = value ? ({ file: {} } as unknown as MarkdownView) : null;
    },
    setFrontmatter(value: Record<string, unknown> | undefined) {
      frontmatter = value;
    },
    emitWorkspace(event: string) {
      handlers.get(event)?.();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
});

afterEach(() => {
  vi.useRealTimers();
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
