import { Plugin, type App, type PluginManifest, type PluginSettingTab } from "obsidian";
import { DEFAULT_SETTINGS, Strategy, WakeLockPluginSettings, type WakeLockPluginSettingsData } from "settings";
import { Log } from "utils/helper";
import { describe, expect, it, onTestFinished, vi } from "vitest";

class TestPlugin extends Plugin { }

/** Loads settings from the raw content of `data.json` and records the settings tab and what each save would write. */
async function loadSettings(raw: unknown) {
  const plugin = new TestPlugin({} as App, {} as PluginManifest);
  const loadData = vi.spyOn(plugin, "loadData").mockResolvedValue(raw);
  // `saveData` receives the live settings object, so copy what each call would write.
  const saved: WakeLockPluginSettingsData[] = [];
  const saveData = vi.spyOn(plugin, "saveData").mockImplementation(async (data: WakeLockPluginSettingsData) => {
    saved.push({ ...data });
  });
  let tab!: PluginSettingTab;
  vi.spyOn(plugin, "addSettingTab").mockImplementation(settingTab => { tab = settingTab });
  const settings = await WakeLockPluginSettings.load(plugin);
  return { settings, tab, loadData, saveData, saved };
}

const VALID_SETTINGS: WakeLockPluginSettingsData = {
  isActive: true,
  rememberOnStartUp: true,
  showInStatusBar: !DEFAULT_SETTINGS.showInStatusBar,
  showNotifications: false,
  devMode: true,
  strategy: Strategy.EditorTyping,
  wakeLockDelay: 7.5,
};

it.each<{ name: string, raw: unknown, expected: Partial<WakeLockPluginSettingsData> }>([
  { name: "an unknown strategy", raw: { strategy: "bogus" }, expected: { strategy: Strategy.Always } },
  { name: "a delay that is no number", raw: { wakeLockDelay: "abc" }, expected: { wakeLockDelay: 5 } },
  { name: "a delay above the maximum", raw: { wakeLockDelay: 30 }, expected: { wakeLockDelay: 10 } },
  { name: "a delay below the minimum", raw: { wakeLockDelay: 0 }, expected: { wakeLockDelay: 0.5 } },
  {
    name: "a toggle that is no boolean",
    raw: { isActive: "yes", rememberOnStartUp: true },
    expected: { isActive: DEFAULT_SETTINGS.isActive, rememberOnStartUp: true },
  },
  { name: "a missing file", raw: null, expected: DEFAULT_SETTINGS },
  {
    name: "an active state that is not remembered",
    raw: { isActive: true, rememberOnStartUp: false },
    expected: { isActive: false, rememberOnStartUp: false },
  },
  {
    name: "an active state that is remembered",
    raw: { isActive: true, rememberOnStartUp: true },
    expected: { isActive: true, rememberOnStartUp: true },
  },
  { name: "valid values", raw: VALID_SETTINGS, expected: VALID_SETTINGS },
])("loads $name without saving", async ({ raw, expected }) => {
  const { settings, saved } = await loadSettings(raw);
  for (const [key, value] of Object.entries(expected)) {
    expect(settings[key as keyof WakeLockPluginSettingsData], key).toBe(value);
  }
  expect(saved).toEqual([]);
});

it("creates a new instance on each load", async () => {
  const first = await loadSettings(null);
  const second = await loadSettings(null);
  expect(second.settings).not.toBe(first.settings);
});

it("keeps an unknown key on the next save", async () => {
  const { settings, saved } = await loadSettings({ futureSetting: "kept" });
  await settings.update("showNotifications", false);
  expect(saved).toEqual([{ ...DEFAULT_SETTINGS, showNotifications: false, futureSetting: "kept" }]);
});

it("applies an external rememberOnStartUp change and keeps it on the next save", async () => {
  const { settings, loadData, saved } = await loadSettings({ ...DEFAULT_SETTINGS, isActive: true, rememberOnStartUp: false });
  expect(settings.rememberOnStartUp).toBe(false);

  loadData.mockResolvedValue({ ...DEFAULT_SETTINGS, isActive: true, rememberOnStartUp: true });
  await settings.reloadSettings();
  expect(settings.rememberOnStartUp).toBe(true);

  await settings.update("showNotifications", !settings.showNotifications);
  expect(saved.at(-1)).toEqual({ ...DEFAULT_SETTINGS, isActive: false, rememberOnStartUp: true, showNotifications: false });
});

it("applies an external change at once, with one event per changed key, a final change event, and no save", async () => {
  const before = { ...DEFAULT_SETTINGS, isActive: true, rememberOnStartUp: true };
  const { settings, loadData, saved } = await loadSettings(before);
  const changes = { isActive: false, devMode: true, strategy: Strategy.EditorTyping, wakeLockDelay: 7 };
  const events: { type: string, seen: WakeLockPluginSettingsData }[] = [];
  for (const key of [...Object.keys(DEFAULT_SETTINGS) as (keyof WakeLockPluginSettingsData)[], "change" as const]) {
    settings.addEventListener(key, ev => { events.push({ type: ev.type, seen: { ...ev.detail } }) });
  }

  loadData.mockResolvedValue({ ...before, ...changes });
  await settings.reloadSettings();

  expect.soft(saved).toEqual([]);
  expect.soft(events.map(({ type }) => type)).toEqual(["isActive", "devMode", "strategy", "wakeLockDelay", "change"]);
  for (const { type, seen } of events) {
    expect.soft(seen, type).toEqual({ ...before, ...changes });
  }
  expect.soft(Log.devMode).toBe(true);
});

it.each<{ name: string, raw: unknown }>([
  { name: "invalid", raw: { ...VALID_SETTINGS, strategy: "bogus", wakeLockDelay: "abc", isActive: "yes" } },
  { name: "missing", raw: {} },
  { name: "no", raw: null },
])("keeps the current settings when a reload has $name values", async ({ raw }) => {
  const { settings, loadData, saved } = await loadSettings(VALID_SETTINGS);
  loadData.mockResolvedValue(raw);
  await settings.reloadSettings();
  for (const [key, value] of Object.entries(VALID_SETTINGS)) {
    expect(settings[key as keyof WakeLockPluginSettingsData], key).toBe(value);
  }
  expect(saved).toEqual([]);
});

describe("isActive on an external change", () => {
  /** Loads `raw`; `reload` applies changes to it one after the other and `events` lists each announced `isActive`. */
  async function loadAndTrack(raw: Partial<WakeLockPluginSettingsData> | null) {
    const loaded = await loadSettings(raw);
    const events: boolean[] = [];
    loaded.settings.addEventListener("isActive", ev => { events.push(ev.detail.isActive) });
    let file = raw;
    const reload = async (changes: Partial<WakeLockPluginSettingsData>) => {
      file = { ...file, ...changes };
      loaded.loadData.mockResolvedValue(file);
      await loaded.settings.reloadSettings();
    };
    return { ...loaded, events, reload };
  }

  it.each<{ name: string, changes: Partial<WakeLockPluginSettingsData> }>([
    { name: "another setting", changes: { showInStatusBar: !DEFAULT_SETTINGS.showInStatusBar } },
    { name: "rememberOnStartUp", changes: { rememberOnStartUp: true } },
  ])("stays off when only $name changes and the file still says active", async ({ changes }) => {
    const { settings, events, reload } = await loadAndTrack({ isActive: true, rememberOnStartUp: false });
    await reload(changes);
    expect(settings).toMatchObject({ isActive: false, ...changes });
    expect(events).toEqual([]);
  });

  it("stays off when the active state goes missing from the file and comes back", async () => {
    const { settings, events, loadData, reload } = await loadAndTrack({ isActive: true, rememberOnStartUp: false });
    loadData.mockResolvedValue({ rememberOnStartUp: false });
    await settings.reloadSettings();
    await reload({ isActive: true });
    expect(settings.isActive).toBe(false);
    expect(events).toEqual([]);
  });

  it("follows the file once its value changes, even if it is not remembered", async () => {
    const { settings, events, reload, saved } = await loadAndTrack({ isActive: true, rememberOnStartUp: false });
    await reload({ isActive: false });
    expect(settings.isActive).toBe(false);
    await reload({ isActive: true });
    expect(settings.isActive).toBe(true);
    expect(events).toEqual([true]);
    expect(saved).toEqual([]);
  });

  it("follows the first file that appears after loading without one", async () => {
    const { settings, events, reload } = await loadAndTrack(null);
    await reload({ isActive: true });
    expect(settings.isActive).toBe(true);
    expect(events).toEqual([true]);
  });

  it("follows the file when it is remembered", async () => {
    const { settings, events, reload } = await loadAndTrack({ isActive: true, rememberOnStartUp: true });
    await reload({ isActive: false });
    expect(settings.isActive).toBe(false);
    expect(events).toEqual([false]);
  });

  it("compares the file with the last local save", async () => {
    const { settings, events, reload, saved } = await loadAndTrack({ isActive: true, rememberOnStartUp: true });
    await settings.update("isActive", false);
    await reload({ ...saved.at(-1) });
    expect(events).toEqual([false]);
    await reload({ isActive: true });
    expect(events).toEqual([false, true]);
  });

  it("follows the file after a save of another setting has written the start-up state", async () => {
    const { settings, events, reload, saved } = await loadAndTrack({ isActive: true, rememberOnStartUp: false });
    await settings.update("showNotifications", false);
    expect(saved).toMatchObject([{ isActive: false }]);
    await reload({ ...saved.at(-1), isActive: true });
    expect(events).toEqual([true]);
  });
});

it("updates a setting: event first, then one save that the caller can await", async () => {
  const { settings, saveData } = await loadSettings(DEFAULT_SETTINGS);
  const log: string[] = [];
  const pendingSave = Promise.withResolvers<void>();
  saveData.mockImplementation((data: WakeLockPluginSettingsData) => {
    log.push(`save ${data.wakeLockDelay}`);
    return pendingSave.promise;
  });
  settings.addEventListener("wakeLockDelay", ev => { log.push(`event ${ev.detail.wakeLockDelay}`) });

  const updated = settings.update("wakeLockDelay", 7).then(() => log.push("resolved"));
  expect(log).toEqual(["event 7", "save 7"]);
  await new Promise(resolve => setTimeout(resolve));
  expect(log).toEqual(["event 7", "save 7"]);

  pendingSave.resolve();
  await updated;
  expect(log).toEqual(["event 7", "save 7", "resolved"]);
});

it("ignores an update to the current value", async () => {
  const { settings, saved } = await loadSettings(DEFAULT_SETTINGS);
  const listener = vi.fn();
  settings.addEventListener("wakeLockDelay", listener);
  await settings.update("wakeLockDelay", DEFAULT_SETTINGS.wakeLockDelay);
  expect(listener).not.toHaveBeenCalled();
  expect(saved).toEqual([]);
});

it("reads the tab's controls from the settings", async () => {
  const { tab } = await loadSettings(VALID_SETTINGS);
  expect(tab.getControlValue("wakeLockDelay")).toBe(VALID_SETTINGS.wakeLockDelay);
});

it("saves a control change in the tab once, as plain data, and returns the pending save", async () => {
  const { settings, tab, saveData } = await loadSettings({ ...DEFAULT_SETTINGS, isActive: true });
  const pendingSave = Promise.withResolvers<void>();
  saveData.mockReturnValue(pendingSave.promise);
  const onSaved = vi.fn();

  const saving = Promise.resolve(tab.setControlValue("wakeLockDelay", 7)).then(onSaved);
  expect(settings.wakeLockDelay).toBe(7);
  expect(saveData.mock.calls).toStrictEqual([[{ ...DEFAULT_SETTINGS, isActive: false, wakeLockDelay: 7 }]]);
  await new Promise(resolve => setTimeout(resolve));
  expect(onSaved).not.toHaveBeenCalled();

  pendingSave.resolve();
  await saving;
  expect(onSaved).toHaveBeenCalledOnce();
});

describe("refresh of the settings tab", () => {
  async function loadTab() {
    const loaded = await loadSettings({ ...DEFAULT_SETTINGS, isActive: true }); // not remembered, so it starts off
    return { ...loaded, refresh: vi.spyOn(loaded.tab, "update") };
  }

  it("happens once for a change made outside the tab", async () => {
    const { settings, refresh } = await loadTab();
    await settings.update("isActive", true);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("happens once for a reload with several changes and not for one without", async () => {
    const { settings, loadData, refresh } = await loadTab();
    await settings.reloadSettings();
    expect(refresh).not.toHaveBeenCalled();

    loadData.mockResolvedValue(VALID_SETTINGS);
    await settings.reloadSettings();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("skips the tab's own change, but not an outside change while that one is being saved", async () => {
    const { settings, tab, saveData, refresh } = await loadTab();
    const pendingSave = Promise.withResolvers<void>();
    saveData.mockReturnValueOnce(pendingSave.promise);

    const saving = tab.setControlValue("wakeLockDelay", 7);
    expect(refresh).not.toHaveBeenCalled();
    await settings.update("isActive", true);
    expect(refresh).toHaveBeenCalledOnce();

    pendingSave.resolve();
    await saving;
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([
    { name: "drops the focus of a control in a background window", windowFocused: false, inTab: true, keepsFocus: false },
    { name: "keeps the focus of a control in the focused window", windowFocused: true, inTab: true, keepsFocus: true },
    { name: "keeps the focus of an element outside the tab", windowFocused: false, inTab: false, keepsFocus: true },
  ])("$name", async ({ windowFocused, inTab, keepsFocus }) => {
    const { settings, tab, refresh } = await loadTab();
    // Settings open in their own window, which an iframe stands in for: it has its own document and DOM classes.
    const frame = document.body.appendChild(document.createElement("iframe"));
    onTestFinished(() => frame.remove());
    const settingsDocument = frame.contentDocument!;
    vi.spyOn(settingsDocument, "hasFocus").mockReturnValue(windowFocused);
    vi.spyOn(document, "hasFocus").mockReturnValue(!windowFocused);
    settingsDocument.body.append(tab.containerEl);
    const control = settingsDocument.createElement("input");
    (inTab ? tab.containerEl : settingsDocument.body).append(control);
    control.focus();
    expect(settingsDocument.activeElement).toBe(control);

    let focusedOnRefresh: boolean | undefined;
    refresh.mockImplementation(() => { focusedOnRefresh = settingsDocument.activeElement === control });
    await settings.update("isActive", true);
    expect(focusedOnRefresh).toBe(keepsFocus);
  });
});
