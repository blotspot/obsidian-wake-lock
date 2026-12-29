[![GitHub Release](https://img.shields.io/github/v/release/blotspot/obsidian-wake-lock?sort=semver)](https://github.com/blotspot/obsidian-wake-lock/releases/latest) [![GitHub Release](https://img.shields.io/github/v/release/blotspot/obsidian-wake-lock?include_prereleases&label=latest)](https://github.com/blotspot/obsidian-wake-lock/releases) [![License](https://img.shields.io/badge/license-GPL--3.0-purple.svg)](https://opensource.org/license/gpl-3-0)

# Cook Mode

A plugin for [Obsidian](https://obsidian.md) that ensures your screen stays awake while using the app. It leverages the [Screen Wake Lock API](https://www.w3.org/TR/screen-wake-lock/) to prevent your screen from going dark without interaction, making it ideal for long reading, writing or brainstorming sessions, or for using Obsidian as a cook book.

## Features

- **Keeps the display awake** while Cook Mode is on and a note window (the main window or a pop-out) has focus. The lock is released while you are in the settings.
- **Multiple activation strategies** (see [Activation Strategies](#activation-strategies)):
  - **Always on**: Keeps the screen awake while a note window has focus.
  - **Frontmatter**: Control activation per note.
  - **Editor focus**: Keeps the screen awake while a Markdown note is active.
  - **Editor typing**: Like **Editor focus**, but only after you pause typing.
- **Cross-platform support**: Works on desktop and mobile platforms (with some limitations on iOS).
- **Ribbon icon, hotkey and command palette integration** for quick toggling.
- **Status bar integration** (desktop): Displays the current Cook Mode state.

## Usage

1. Enable the plugin.
2. Turn Cook Mode on with the **Cook Mode: Toggle** command.
3. When the screen wake lock is acquired, a "WakeLock on. Start cooking!" notification appears (if **Show notifications** is on). With the default **Always on** strategy this happens right away.

**Remember on start-up** is off by default, so Cook Mode is off each time Obsidian starts until you turn it on. Enable the setting to restore the last state instead.

You can toggle Cook Mode through:

- The ribbon icon (tooltip **Toggle Cook Mode**).
- The command palette (**Cook Mode: Toggle**).
- Hotkeys (configurable in Obsidian settings).
- The status bar icon (desktop, if **Show in status bar** is on).
- The **Use Cook Mode** setting.

You can change the strategy in the settings or with these commands:

- **Cook Mode: Switch to simple strategy (always on)**
- **Cook Mode: Switch to frontmatter strategy (on when frontmatter key is set)**
- **Cook Mode: Switch to active editor strategy (on when editor is active)**
- **Cook Mode: Switch to editor typing strategy (on after a few seconds of typing inactivity)**
- **Cook Mode: Switch between all available strategies**

### Activation Strategies

All strategies keep the screen awake only while Cook Mode is on and a note window has focus: the main Obsidian window or a pop-out window. Each strategy applies to the note in the focused window. The lock is released when no note window has focus, or while you use an embedded website, such as a YouTube video. Select the note again to get it back. The same applies after you leave a canvas card with Escape: click the canvas to get the lock back.

- **Always on** (default): Keeps the screen awake with no further conditions.
- **Frontmatter**: Use `cook-mode: true` in the frontmatter definition to keep the screen awake while the file is active. The lock is released when you switch to a note without it, another view such as the graph, or a sidebar, and comes back when you return to a `cook-mode` note.
- **Editor focus**: Keeps the screen awake while a Markdown view is active. The cursor does not need to be in the editor.
- **Editor typing**: Like **Editor focus**, but releases the lock while you type and acquires it again after the **Activation delay** passes without changes. Switching notes or windows, or closing a pop-out, restarts the delay.

The lock is also released while you are in the settings. On mobile, or on desktop with **Open settings in new window** off, settings open inside the note window, and the lock comes back when you close them. In current desktop versions of Obsidian, settings open in their own window by default: the lock is released while that window has focus and comes back when a note window has focus again. With **Editor typing**, the lock comes back after the **Activation delay**.

Don't minimize the main window while you use a pop-out. If you do, the lock is released and isn't requested again until the main window is visible.

## Settings

- **Use Cook Mode**: Turns Cook Mode on or off.
- **Remember on start-up**: Restores the last on/off state when Obsidian starts. Default: off.
- **Activation strategy**: **Always on**, **Frontmatter**, **Editor focus** or **Editor typing**. Default: **Always on**.
- **Activation delay**: Seconds without typing before the lock is acquired, from 0.5 to 10. Shown only for **Editor typing**. Default: 5.
- **Show in status bar**: Shows the Cook Mode state in the status bar. Default: on for desktop, off for mobile.
- **Show notifications**: Shows notification messages about Cook Mode and wake lock events. Default: on.
- **Developer mode**: Writes debug logs to the developer tools. Default: off.

## Disclosure

**Network use: none.** Cook Mode makes no network requests, collects no data and has no telemetry.

Automated code scans may report the plugin's `wakeLock.request()` calls as network requests. They are calls to the [Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API), which asks your device to keep the screen on. This happens entirely on your device, and nothing is sent anywhere.

## Compatibility

Requires Obsidian 1.13.0 or later.

See: [Browser Compatibility for the Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/WakeLock#browser_compatibility).

### iOS Limitations

Due to partial compatibility, the plugin may not work flawlessly on iOS devices. If the wake lock does not activate when starting the app, try disabling and re-enabling the plugin one or two times. Once it works, it will continue to function until the app is restarted. For convenience, consider creating a keyboard shortcut or configuring your mobile toolbar.

> [!NOTE]
> For devices running _iOS 18.4_ and later, this is no longer relevant.

## Installation

### From Community plugins

1. In Obsidian, open **Settings → Community plugins** and turn on community plugins if they are off.
2. Select **Browse** and search for "Cook Mode".
3. Select **Install**, then **Enable**.

### From GitHub

1. Open the [latest release](https://github.com/blotspot/obsidian-wake-lock/releases/latest).
2. Download `main.js` and `manifest.json` (and `styles.css`, if the release lists it). Alternatively, download `plugin.zip` and unzip it; it contains the files without a folder.
3. Put the files in `<vault>/.obsidian/plugins/screen-wake-lock/`. Create the folder if it does not exist.
4. Reload Obsidian, then enable **Cook Mode** under **Settings → Community plugins**.

### As beta plugin (using BRAT)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from the Community Plugins in Obsidian.
1. Open the command palette and run the command `BRAT: Add a beta plugin for testing`
1. Copy the project link (https://github.com/blotspot/obsidian-wake-lock) into the modal that opens up.
1. Make sure **Enable after installing the plugin** is checked
1. Click on **Add Plugin**

#### Updating

Beta plugins can be updated using the command palette by running the command `Check for updates to all beta plugins and UPDATE`. Optionally, beta plugins can be configured to auto-update when starting Obsidian. This feature can be enabled in the BRAT plugin settings tab.
