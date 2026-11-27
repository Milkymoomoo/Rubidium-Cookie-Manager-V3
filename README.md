<p align="center"><img src="docs/images/rubidium-overview-banner.png" alt="Rubidium Cookie Manager: download the release, load it unpacked in Brave or Chrome, then open the Log to clear entries that are off or clear all logs" width="100%"></p>

# Rubidium Cookie Manager

**A small Manifest V3 extension for Brave and Chrome that lets you select cookies, delete them, auto-reject the ones you do not want, and clear the cookie log when it gets long.**

No store listing is required. Unzip the release, load the folder as an unpacked extension, and click the toolbar icon.

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-fb7185">
  <img alt="Brave and Chrome" src="https://img.shields.io/badge/Brave%20%26%20Chrome-supported-fbbf24">
  <img alt="Version 1.3" src="https://img.shields.io/badge/version-1.3-22d3ee">
  <a href="LICENSE.md"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
</p>

## Contents

- [Quick start](#quick-start)
- [What you need](#what-you-need)
- [What you can do](#what-you-can-do)
- [Clearing the cookie log](#clearing-the-cookie-log)
- [Troubleshooting](#troubleshooting)
- [Checks](#checks)
- [Credits and licence](#credits-and-licence)

## Quick start

1. Download the latest **[Release](https://github.com/Milkymoomoo/Rubidium-Cookie-Manager-V3/releases/latest)** and unzip it.
2. Open `brave://extensions` in Brave, or `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
5. Click the extension icon in the toolbar. You can pin it from the extensions menu so it stays visible.

> [!TIP]
> Click the **Log** tab on the left to open the cookie history. Turn on **Auto-reject** to delete a cookie and block it from coming back. If the log gets long and the browser feels slow, use **Clear entries that are off** or **Clear all logs**.

To pick up a later version, unzip the new release over the same folder (or load the new folder), then click **Reload** on the extensions page.

## What you need

| | |
|---|---|
| **Browser** | Brave, Chrome, or another Chromium browser that can load a Manifest V3 unpacked extension |
| **Permission** | The extension asks for cookie access, storage, and access to all sites, so it can list and delete cookies and remember Auto-reject choices |

You do not need to install Node, Python, or any other toolchain to use the release.

## What you can do

<p align="center"><img src="docs/images/ui-feature-guide.png" alt="Annotated Rubidium Cookie Manager popup showing the cookie log, Auto-reject switches, Clear entries that are off, Clear all logs, the current cookie list, and the Delete and Refresh buttons" width="100%"></p>

### See what is stored right now

The right-hand list shows the cookies currently stored in this browser, grouped by site. Search by domain or cookie name. Tick one cookie, or tick a site name to select every cookie in that group. Hover a name to see its details.

### Keep a log of every cookie this browser has seen

The left-hand **Cookie Log** records each cookie the first time it shows up, even if it is later deleted. Each row shows the cookie name, its domain, and whether it is still stored. The count at the top tells you how many are logged and how many are auto-rejected.

### Auto-reject a cookie

Turn on the **Auto-reject** switch next to a log entry to delete that cookie and block it from coming back. While the switch is on, the extension removes it again if the site tries to set it. The red mark on the row, and the badge on the Log tab, show that Auto-reject is on. Turn the switch off to allow that cookie again.

### Delete cookies now

**Delete Selected** removes the cookies you have ticked in the right-hand list. **Delete All** removes every cookie the extension can see. **Refresh** reloads both lists.

## Clearing the cookie log

A long log can slow the browser down, because every cookie this browser has seen stays in the log until you clear it. The two buttons under the count are there for that.

**Clear entries that are off** removes every log entry whose Auto-reject switch is off. Entries with Auto-reject on stay in the log, and those cookies stay blocked. The search box is ignored; this looks at the whole log.

**Clear all logs** removes every log entry, including ones with Auto-reject on. That also turns off Auto-reject for those cookies, because the switch is stored as part of the log entry.

Both buttons show a confirmation in the log panel, with Confirm and Cancel. Neither one deletes the cookies that are still stored in the browser. Those stay in the right-hand list. After you clear an entry, it stays out of the log until that cookie is set or changed again. Opening the popup, or restarting the browser, does not put a cleared entry back on its own.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Could not load the cookie log" | Open the extensions page, click **Reload** on Rubidium Cookie Manager, then open it from the toolbar again. |
| The clear buttons are greyed out | **Clear entries that are off** is only available when at least one entry has Auto-reject off. **Clear all logs** is only available when the log is not already empty. |
| Auto-reject stopped after **Clear all logs** | That is expected. Clearing the whole log also clears those Auto-reject choices. Open the log and turn the switches back on for the cookies you still want blocked. |
| The log grew again after I cleared it | New or changed cookies are added to the log as they appear. Use the clear buttons again whenever it gets long. |
| The extension does not appear, or Brave or Chrome warns that it cannot be loaded | Turn on **Developer mode**, then choose the folder that contains `manifest.json` (not a parent folder, and not a zip file). |

## Checks

If you have [Node.js](https://nodejs.org/) 20 or later, you can run the built-in checks from the source folder:

```text
npm install
npm test
```

The checks cover clearing entries that are off, clearing all logs, empty and large logs, reload persistence, and the existing Auto-reject and cookie-list behaviour. They use only sample data such as `example.com`. This copy was checked with Node 24: **89 passed, 0 failed**.

## Credits and licence

Rubidium Cookie Manager is a Manifest V3 extension for Brave and Chrome. Licence: [MIT](LICENSE.md).
