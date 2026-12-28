import { Notice, type App, type PluginManifest } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import WakeLockPlugin from "../src/plugin";
import { installWakeLockApi } from "./mocks/wake-lock";

function createPlugin() {
  const app = {
    workspace: { on: vi.fn(), off: vi.fn(), getActiveViewOfType: vi.fn(), onLayoutReady: vi.fn() },
    metadataCache: { on: vi.fn(), off: vi.fn(), getFileCache: vi.fn() },
  } as unknown as App;
  return new WakeLockPlugin(app, {} as PluginManifest);
}

afterEach(() => {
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

  it("only shows a notice when wake locks are not supported", async () => {
    const plugin = createPlugin();

    await expect(plugin.onload()).resolves.toBeUndefined();

    expect(vi.mocked(Notice).mock.calls).toEqual([["Cook Mode not supported, disabling plugin."]]);
  });

  it("ignores external settings changes when wake locks are not supported", async () => {
    const plugin = createPlugin();
    await plugin.onload();

    expect(() => plugin.onExternalSettingsChange()).not.toThrow();
  });
});
