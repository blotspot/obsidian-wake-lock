import { Notice, type App, type PluginManifest } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Strategy } from "settings";
import WakeLockPlugin from "../src/plugin";
import { createSentinel, installWakeLockApi } from "./mocks/wake-lock";

const plugins: WakeLockPlugin[] = [];

/** @param data what `loadData()` returns, by default no saved settings */
function createPlugin(data: unknown = null) {
  const app = {
    workspace: {
      on: vi.fn(),
      off: vi.fn(),
      getActiveViewOfType: vi.fn(() => ({})),
      iterateAllLeaves: vi.fn(),
      onLayoutReady: vi.fn((callback: () => void) => callback()),
    },
    metadataCache: { on: vi.fn(), off: vi.fn(), getFileCache: vi.fn() },
  } as unknown as App;
  const plugin = new WakeLockPlugin(app, {} as PluginManifest);
  vi.spyOn(plugin, "loadData").mockResolvedValue(data);
  plugin.load();
  plugins.push(plugin);
  return plugin;
}

/** Uses fake timers, focuses the window, and grants each wake lock request. */
function setUpWakeLock() {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const { sentinel, release } = createSentinel();
  const request = vi.fn(async () => sentinel);
  installWakeLockApi(request);
  return { request, release };
}

/** Loads a plugin with Cook Mode on and waits until it holds a wake lock. */
async function createActivePlugin(strategy: Strategy) {
  const { request, release } = setUpWakeLock();
  const data = { isActive: true, rememberOnStartUp: true, strategy, wakeLockDelay: 5 };
  const plugin = createPlugin(data);

  await plugin.onload();
  await vi.advanceTimersByTimeAsync(6000);
  expect(request).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();

  const reload = async (changes: object) => {
    vi.spyOn(plugin, "loadData").mockResolvedValue({ ...data, ...changes });
    await plugin.onExternalSettingsChange();
  };
  return { reload, request, release };
}

afterEach(() => {
  plugins.splice(0).forEach(plugin => plugin.unload());
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "wakeLock");
});

describe("WakeLockPlugin", () => {
  it("registers its commands on load", async () => {
    installWakeLockApi(vi.fn());
    const plugin = createPlugin();
    const addCommand = vi.spyOn(plugin, "addCommand");

    await plugin.onload();

    expect(addCommand.mock.calls.map(([command]) => command.id)).toEqual([
      "toggle",
      "switch-simple-strategy",
      "switch-frontmatter-strategy",
      "switch-active-editor-strategy",
      "switch-editor-typing-strategy",
      "switch-strategy",
    ]);
  });

  it("requests a lock on the toggle command and adapts it to the strategy commands", async () => {
    const { request, release } = setUpWakeLock();
    const plugin = createPlugin();
    const addCommand = vi.spyOn(plugin, "addCommand");
    await plugin.onload();
    const runCommand = async (id: string) => {
      addCommand.mock.calls.find(([command]) => command.id === id)?.[0].callback?.();
      await vi.advanceTimersByTimeAsync(1000);
    };

    await runCommand("toggle");
    expect(request).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();

    await runCommand("switch-frontmatter-strategy"); // no note with the frontmatter key is open
    expect(request).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();

    await runCommand("switch-simple-strategy");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("starts with Cook Mode off, without a save or a notice, when the active state is not remembered", async () => {
    installWakeLockApi(vi.fn());
    const plugin = createPlugin({ isActive: true, rememberOnStartUp: false });
    const saveData = vi.spyOn(plugin, "saveData");

    await plugin.onload();
    await new Promise(resolve => setTimeout(resolve)); // let late events arrive

    expect(plugin.settings.isActive).toBe(false);
    expect(saveData).not.toHaveBeenCalled();
    expect(Notice).not.toHaveBeenCalled();
  });

  it("only shows a notice when wake locks are not supported", async () => {
    const plugin = createPlugin();

    await expect(plugin.onload()).resolves.toBeUndefined();

    expect(vi.mocked(Notice).mock.calls).toEqual([["Cook Mode not supported, disabling plugin."]]);
  });

  it("ignores external settings changes when wake locks are not supported", async () => {
    const plugin = createPlugin();
    await plugin.onload();

    await expect(plugin.onExternalSettingsChange()).resolves.toBeUndefined();
  });

  it("lets Obsidian wait until external settings changes are applied", async () => {
    installWakeLockApi(vi.fn());
    const plugin = createPlugin();
    await plugin.onload();
    vi.spyOn(plugin, "loadData").mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve({ wakeLockDelay: 7 })))
    );

    await plugin.onExternalSettingsChange();

    expect(plugin.settings.wakeLockDelay).toBe(7);
  });

  it.each([
    { strategy: Strategy.Always, releases: 0 },
    { strategy: Strategy.EditorTyping, releases: 1 },
  ])("releases the lock $releases times when the delay changes with the $strategy strategy", async ({ strategy, releases }) => {
    const { reload, release } = await createActivePlugin(strategy);

    await reload({ wakeLockDelay: 7 });

    expect(release).toHaveBeenCalledTimes(releases);
  });

  it("stops watching focus when a reload turns Cook Mode off and changes the strategy", async () => {
    const { reload, request, release } = await createActivePlugin(Strategy.Always);

    await reload({ isActive: false, strategy: Strategy.EditorActive });
    expect(release).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(1000);

    expect(request).toHaveBeenCalledOnce();
  });
});
