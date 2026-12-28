import { App, ExtraButtonComponent, Platform, Plugin, PluginSettingTab, SettingDefinitionItem } from "obsidian";
import { APP_DISPLAY_NAME, APP_ICON, APP_ID } from "utils/constants";
import { Log } from "utils/helper";

/** Each event is named after the setting that changed; `change` follows once per update or reload. */
type SettingsEventMap = Record<SettingKey | "change", CustomEvent<WakeLockPluginSettingsData>>;

class SettingsEventTarget extends EventTarget {
  addEventListener<K extends keyof SettingsEventMap>(
    type: K,
    listener: (ev: SettingsEventMap[K]) => void,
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

export class WakeLockPluginSettings extends SettingsEventTarget {
  private context: Plugin;
  private data!: WakeLockPluginSettingsData;
  /** `isActive` as last read from or written to `data.json`. Differs from `data.isActive` after a start-up reset. */
  private storedIsActive!: boolean;

  static async load(context: Plugin) {
    const settings = new WakeLockPluginSettings(context);
    await settings.loadSettings();
    Log.devMode = settings.data.devMode;
    context.addSettingTab(new WakeLockSettingsTab(context.app, context, settings));
    return settings;
  }

  private constructor(context: Plugin) {
    super();
    this.context = context;
  }

  get isActive(): boolean {
    return this.data.isActive;
  }

  get rememberOnStartUp(): boolean {
    return this.data.rememberOnStartUp;
  }

  get showInStatusBar(): boolean {
    return this.data.showInStatusBar;
  }

  get strategy(): Strategy {
    return this.data.strategy;
  }

  get wakeLockDelay(): number {
    return this.data.wakeLockDelay;
  }

  get showNotifications(): boolean {
    return this.data.showNotifications;
  }

  get devMode(): boolean {
    return this.data.devMode;
  }

  /**
   * Changes one setting; does nothing if the value stays the same. Listeners have already run when this returns.
   * The promise resolves once the change is saved.
   */
  async update<K extends SettingKey>(key: K, value: WakeLockPluginSettingsData[K]) {
    if (this.data[key] === value) return;
    this.data[key] = value;
    this.notify([key]);
    await this.save();
  }

  /** Announces changed settings: one event per key, in the given order, then `change`. Without keys, no event. */
  private notify(keys: SettingKey[]) {
    Log.devMode = this.data.devMode;
    if (keys.length === 0) return;
    for (const type of [...keys, "change"]) {
      this.dispatchEvent(new CustomEvent(type, { detail: this.data }));
    }
  }

  /**
   * Load settings on start-up. Unless it is remembered, `isActive` is reset in memory only: saving the reset
   * could switch Cook Mode off on a synced device.
   */
  private async loadSettings() {
    this.data = parseSettings(await this.context.loadData(), DEFAULT_SETTINGS);
    this.storedIsActive = this.data.isActive;
    if (!this.data.rememberOnStartUp) this.data.isActive = false;
  }

  /**
   * Applies an external change of `data.json`. Listeners run after all values are replaced; nothing is saved.
   * `isActive` only changes if its value in the file did, so a value left from an earlier session has no effect.
   */
  async reloadSettings() {
    const raw: unknown = await this.context.loadData();
    const next = parseSettings(raw, { ...this.data, isActive: this.storedIsActive });
    const storedIsActive = next.isActive;
    if (storedIsActive === this.storedIsActive) next.isActive = this.data.isActive;
    this.storedIsActive = storedIsActive;
    const changed = SETTING_KEYS.filter(key => next[key] !== this.data[key]);
    this.data = next;
    this.notify(changed);
  }

  /**
   * save current settings
   */
  private async save() {
    this.storedIsActive = this.data.isActive;
    await this.context.saveData(this.data);
  }
}

export interface WakeLockPluginSettingsData {
  isActive: boolean;
  rememberOnStartUp: boolean;
  showInStatusBar: boolean;
  showNotifications: boolean;
  devMode: boolean;
  strategy: Strategy;
  wakeLockDelay: number;
}

export enum Strategy {
  Always = "always",
  EditorActive = "editor-active",
  EditorTyping = "editor-typing",
  Frontmatter = "frontmatter",
}

export const DEFAULT_SETTINGS: WakeLockPluginSettingsData = {
  isActive: false,
  rememberOnStartUp: false,
  showNotifications: true,
  showInStatusBar: Platform.isDesktop,
  devMode: false,
  strategy: Strategy.Always,
  wakeLockDelay: 5,
};

type SettingKey = keyof WakeLockPluginSettingsData;

// `isActive` must stay first, because a reload notifies in this order. The plugin only disables a replaced
// strategy while `isActive` is true, so notifying `strategy` first when Cook Mode is turned off as well
// would leave the old strategy's focus listeners attached.
const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

/** Limits of `wakeLockDelay` in seconds. */
const MIN_DELAY = 0.5;
const MAX_DELAY = 10;

const isBoolean = (value: unknown) => typeof value === "boolean";

const VALIDATORS: Record<SettingKey, (value: unknown) => boolean> = {
  isActive: isBoolean,
  rememberOnStartUp: isBoolean,
  showNotifications: isBoolean,
  showInStatusBar: isBoolean,
  devMode: isBoolean,
  strategy: value => Object.values(Strategy).includes(value as Strategy),
  wakeLockDelay: value => Number.isFinite(value),
};

/**
 * Returns the settings in `raw`, the content of `data.json`. Missing or invalid values come from `fallback`,
 * and an out-of-range `wakeLockDelay` is clamped. Unknown keys are kept, so that an older plugin version
 * doesn't delete the settings of a newer one.
 */
function parseSettings(raw: unknown, fallback: WakeLockPluginSettingsData): WakeLockPluginSettingsData {
  const valid: Partial<WakeLockPluginSettingsData> = Object.assign({}, raw);
  for (const key of SETTING_KEYS) {
    if (!VALIDATORS[key](valid[key])) delete valid[key];
  }
  const settings = { ...fallback, ...valid };
  settings.wakeLockDelay = Math.min(Math.max(settings.wakeLockDelay, MIN_DELAY), MAX_DELAY);
  return settings;
}

export class WakeLockSettingsTab extends PluginSettingTab {
  settings: WakeLockPluginSettings;
  /** True while the tab itself changes a setting. */
  private ownChange = false;

  public icon = APP_ICON;

  constructor(app: App, plugin: Plugin, settings: WakeLockPluginSettings) {
    super(app, plugin);
    this.settings = settings;
    settings.addEventListener("change", () => {
      // A refresh would move the focus away from the control in use.
      if (!this.ownChange) this.refreshAfterOutsideChange();
    });
  }

  /** Shows the current settings after a change made outside the tab. */
  private refreshAfterOutsideChange() {
    // `update()` doesn't redraw a focused control, to protect a slider being dragged. A clicked toggle keeps the
    // focus when the user moves to another window and would stay outdated, so drop the focus there.
    const doc = this.containerEl.ownerDocument;
    if (!doc.hasFocus() && this.containerEl.contains(doc.activeElement)) {
      (doc.activeElement as HTMLElement).blur();
    }
    this.update();
  }

  getControlValue(key: string) {
    return this.settings[key as SettingKey];
  }

  setControlValue(key: string, value: unknown) {
    this.ownChange = true;
    const saved = this.settings.update(key as SettingKey, value as WakeLockPluginSettingsData[SettingKey]);
    this.ownChange = false; // the events have already fired, only the save is pending
    return saved;
  }

  getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
    const strategyDesc = createFragment();

    strategyDesc.createEl("p").setText("Choose the strategy at which " + APP_DISPLAY_NAME + " is invoked.");

    const ul = strategyDesc.createEl("ul");
    const makeListItem = (title: string, description: string) => {
      const li = ul.createEl("li");
      li.createEl("strong").setText(title);
      li.appendText(` - ${description}`);
    }
    makeListItem("Always on", `Always invoked as long as ${APP_DISPLAY_NAME} is enabled. (Simplest strategy. Remember to engage and disengage ${APP_DISPLAY_NAME} manually.)`);
    makeListItem("Frontmatter", `Invokes only when the frontmatter key "cook-mode" is set to true in the current file. (Check your recipes without your screen going dark.)`);
    makeListItem("Editor focus", `Invokes when an editor window is focused. (Focused on your words and not your screen timeout.)`);
    makeListItem("Editor typing", `Invokes after a few seconds of not typing in the editor window. (Similar to 'Editor focus' but automatically disengages when typing resumes.)`);

    return [
      {
        type: "group",
        heading: "Functionality",
        items: [
          {
            name: "Use " + APP_DISPLAY_NAME,
            desc: "Enable or disable " + APP_DISPLAY_NAME + " to keep the screen from going dark. (Hotkey trigger)",
            control: {
              type: "toggle",
              key: "isActive",
            }
          },
          {
            name: "Remember on start-up",
            desc: "Remember the last active state and apply it on start-up. If disabled, the " + APP_DISPLAY_NAME + " will always be disabled on start-up.",
            control: {
              type: "toggle",
              key: "rememberOnStartUp",
            }
          },
          {
            name: "Activation strategy",
            desc: strategyDesc,
            render: setting => {
              setting
                .addButton(button =>
                  button
                    .setIcon("command")
                    .setTooltip("Configure hotkeys for strategies")
                    .onClick(() => {
                      const hotkeysTab = this.app.setting.openTabById("hotkeys");
                      const containerParent = hotkeysTab.containerEl.parentElement;
                      const titlebar = containerParent?.querySelector(".setting-page-titlebar")
                      if (!titlebar) {
                        const navEl = createDiv({ cls: "setting-page-titlebar" });
                        const backBtn = new ExtraButtonComponent(navEl);
                        backBtn.setIcon("chevron-left")
                        backBtn.onClick(() => {
                          containerParent?.removeChild(navEl);
                          this.app.setting.openTabById(APP_ID);
                        })
                        containerParent?.prepend(navEl);
                      }
                      hotkeysTab.setQuery(APP_ID);
                    })
                )
                .addDropdown(dropdown =>
                  dropdown
                    .addOption(Strategy.Always, "Always on")
                    .addOption(Strategy.Frontmatter, "Frontmatter")
                    .addOption(Strategy.EditorActive, "Editor focus")
                    .addOption(Strategy.EditorTyping, "Editor typing")
                    .setValue(this.settings.strategy)
                    .onChange(value => {
                      void this.setControlValue("strategy", value);
                      this.refreshDomState();
                    })
                );
            }
          },
          {
            name: "Activation delay",
            desc: `Define the amount of seconds after which the ${APP_DISPLAY_NAME} should engage.`,
            visible: () => this.settings.strategy === Strategy.EditorTyping,
            control: {
              type: "slider",
              key: "wakeLockDelay",
              min: MIN_DELAY,
              max: MAX_DELAY,
              step: 0.25,
            }
          }
        ]
      },
      {
        type: "group",
        heading: "Display",
        items: [
          {
            name: "Show in status bar",
            desc: `Adds an icon to the status bar, showing the current ${APP_DISPLAY_NAME} state.`,
            control: {
              type: "toggle",
              key: "showInStatusBar",
            }
          },
          {
            name: "Show notifications",
            desc: "Show notification messages about enable / disable events.",
            control: {
              type: "toggle",
              key: "showNotifications",
            }
          },
          {
            name: "Developer mode",
            desc: "Enable debug logs in the developer tools.",
            control: {
              type: "toggle",
              key: "devMode",
            }
          }
        ]
      }
    ];
  }
}
