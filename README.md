<p align="center"><img src="docs/images/rubidium-overview-banner.png" alt="Rubidium Cookie Manager: download the release, load it unpacked in Brave or Chrome, then use the Log as the gate and the right-hand list to see and delete stored cookies" width="100%"></p>

# Rubidium Cookie Manager

**A small Manifest V3 extension for Brave and Chrome. The left-hand log is the gate: it records cookies and can auto-reject the ones you do not want. The right-hand list shows every cookie currently stored in this browser, and lets you delete them by hand.**

No store listing is required. Unzip the release, load the folder as an unpacked extension, and click the toolbar icon.

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-fb7185">
  <img alt="Brave and Chrome" src="https://img.shields.io/badge/Brave%20%26%20Chrome-supported-fbbf24">
  <img alt="Version 1.4" src="https://img.shields.io/badge/version-1.4-22d3ee">
  <a href="LICENSE.md"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
</p>

## Contents

- [Quick start](#quick-start)
- [What you need](#what-you-need)
- [What you can do](#what-you-can-do)
- [What's new in 1.4](#whats-new-in-14)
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
> The **Log** tab on the left is the gate. Turn on **Auto-reject** to delete a cookie and block it from coming back. The list on the right is the live store: every cookie still on this browser, including ones that are not in the log. If the log gets long and the browser feels slow, use **Clear entries that are off** or **Clear all logs**. Clearing the log never deletes stored cookies.

To pick up a later version, unzip the new release over the same folder (or load the new folder), then click **Reload** on the extensions page.

## What you need

| | |
|---|---|
| **Browser** | Brave, Chrome, or another Chromium browser that can load a Manifest V3 unpacked extension |
| **Permission** | The extension asks for cookie access, storage, and access to all sites, so it can list and delete cookies and remember Auto-reject choices |

You do not need to install Node, Python, or any other toolchain to use the release.

## What you can do

<p align="center"><img src="docs/images/ui-feature-guide.png" alt="Annotated Rubidium Cookie Manager popup showing the cookie log and Auto-reject gate on the left, and the live cookie list with Delete and Refresh on the right" width="100%"></p>

### See every cookie stored right now

The right-hand list is the live store. It shows every cookie currently stored in this browser, grouped by site: every cookie store the extension can see, and partitioned cookies when the browser supports them. The list updates as cookies are set or removed. Search by domain or cookie name. Tick one cookie, or tick a site name to select every cookie in that group. Hover a name to see its details.

A cookie does not have to be in the log to appear here. If it is on the machine and the left-hand gate is not blocking it, it stays in the browser and stays on the right.

### Keep a log of cookies, and use it as the gate

The left-hand **Cookie Log** records each cookie the first time it shows up or changes, even if it is later deleted. Each row shows the cookie name, its domain, and whether it is still stored. The count at the top tells you how many are logged and how many are auto-rejected. The log is the gate and the history; it is not the list of what is stored right now.

### Auto-reject a cookie

Turn on the **Auto-reject** switch next to a log entry to delete that cookie and block it from coming back. While the switch is on, the extension removes it again if the site tries to set it. The red mark on the row, and the badge on the Log tab, show that Auto-reject is on. Cookies whose switch is off, or that were never logged as blocked, are left alone and can be set normally. Turn the switch off to allow that cookie again.

### Delete cookies now

**Delete Selected** removes the cookies you have ticked in the right-hand list, using the correct URL for that cookie's domain, path, and secure flag, including host-only cookies and partitioned cookies. **Delete All** removes every cookie the extension can see. **Refresh** reloads both lists.

## What's new in 1.4

- The right-hand list now shows every cookie currently stored, across cookie stores, including partitioned cookies when the browser supports them. It stays in sync as cookies change.
- Cookies that the left-hand gate does not block are left in the browser and always appear on the right, even if they are not in the log.
- Manual deletion uses the correct URL, store, and partition key, so host-only cookies and partitioned cookies can be removed without touching the others.
- Clearing the log still never deletes stored cookies. Those stay on the right.

## Clearing the cookie log

A long log can slow the browser down, because every cookie this browser has seen stays in the log until you clear it. The two buttons under the count are there for that.

**Clear entries that are off** removes every log entry whose Auto-reject switch is off. Entries with Auto-reject on stay in the log, and those cookies stay blocked. The search box is ignored; this looks at the whole log.

**Clear all logs** removes every log entry, including ones with Auto-reject on. That also turns off Auto-reject for those cookies, because the switch is stored as part of the log entry.

Both buttons show a confirmation in the log panel, with Confirm and Cancel. Neither one deletes the cookies that are still stored in the browser. Those stay in the right-hand list. After you clear an entry, it stays out of the log until that cookie is set or changed again. Opening the popup, or restarting the browser, does not put a cleared entry back on its own.

## Troubleshooting

| Problem | Fix |
|---|---|
| A cookie is on a site but missing from the right-hand list | Click **Refresh**. Version 1.4 lists every store and, where the browser allows it, partitioned cookies. If it is still missing, open the extensions page, click **Reload**, then open the popup again. |
| "Could not load the cookie log" | Open the extensions page, click **Reload** on Rubidium Cookie Manager, then open it from the toolbar again. |
| The clear buttons are greyed out | **Clear entries that are off** is only available when at least one entry has Auto-reject off. **Clear all logs** is only available when the log is not already empty. |
| Auto-reject stopped after **Clear all logs** | That is expected. Clearing the whole log also clears those Auto-reject choices. Open the log and turn the switches back on for the cookies you still want blocked. |
| The log grew again after I cleared it | New or changed cookies are added to the log as they appear. Use the clear buttons again whenever it gets long. Clearing the log does not delete the cookies on the right. |
| The extension does not appear, or Brave or Chrome warns that it cannot be loaded | Turn on **Developer mode**, then choose the folder that contains `manifest.json` (not a parent folder, and not a zip file). |

## Checks

If you have [Node.js](https://nodejs.org/) 20 or later, you can run the built-in checks from the source folder:

```text
npm install
npm test
```

The checks cover the live right-hand list (including other cookie stores and partitioned cookies), Auto-reject, manual deletion of host-only cookies, clearing entries that are off, clearing all logs, empty and large logs, and reload persistence. They use only sample data such as `example.com`. This copy was checked with Node 24: **138 passed, 0 failed**.

## Credits and licence

Rubidium Cookie Manager is a Manifest V3 extension for Brave and Chrome. Licence: [MIT](LICENSE.md).
