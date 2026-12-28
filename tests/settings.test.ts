import { Plugin, type App, type PluginManifest } from "obsidian";
import { DEFAULT_SETTINGS, WakeLockPluginSettings, type WakeLockPluginSettingsData } from "settings";
import { expect, it, vi } from "vitest";

class TestPlugin extends Plugin { }

// `load()` caches its instance statically, so only the first load in this file reads `loadData`.
it("applies an external rememberOnStartUp change and keeps it on the next save", async () => {
  const plugin = new TestPlugin({} as App, {} as PluginManifest);
  const loadData = vi.spyOn(plugin, "loadData").mockResolvedValue({ ...DEFAULT_SETTINGS, rememberOnStartUp: false });
  // `saveData` receives the live settings object, so copy what each call would write.
  const saved: WakeLockPluginSettingsData[] = [];
  vi.spyOn(plugin, "saveData").mockImplementation(async (data: WakeLockPluginSettingsData) => {
    saved.push({ ...data });
  });
  const settings = await WakeLockPluginSettings.load(plugin);
  expect(settings.rememberOnStartUp).toBe(false);

  loadData.mockResolvedValue({ ...DEFAULT_SETTINGS, rememberOnStartUp: true });
  await settings.reloadSettings();
  expect(settings.rememberOnStartUp).toBe(true);

  settings.showNotifications = !settings.showNotifications;
  expect(saved.at(-1)).toEqual({ ...DEFAULT_SETTINGS, rememberOnStartUp: true, showNotifications: false });
});
