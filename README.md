# Custom CSS for Sangoma Phone

A plugin for the unofficial Sangoma Phone builds that have a **Plugins** page
([sangoma-phone-linux](https://github.com/BocajBot/sangoma-phone-linux), plugin API 4 or later). It
restyles the app with your own CSS: **Custom CSS** at the foot of the app's navigation bar (or
☰ / tray / Sangoma Phone menu → Plugins → Custom CSS…) opens an editor that previews changes live.

Builds before plugin API 4 had this built in. Updating such a Linux install puts this plugin in place
and switches it on by itself when you have a `custom.css`, so your look is kept.

## Install

Put this folder into the app's plugins folder under the name `custom-css`, then switch it on under
Plugins → Manage Plugins…

```sh
# Linux
git clone https://github.com/BocajBot/sangoma-phone-custom-css "$HOME/.config/Sangoma Phone/plugins/custom-css"
# Mac
git clone https://github.com/BocajBot/sangoma-phone-custom-css "$HOME/Library/Application Support/Sangoma Phone/plugins/custom-css"
```

To update: `git pull` in that folder, then switch the plugin off and on (or restart the app).

## Using it

- **Live preview:** changes apply to the app's windows as you type. **Save** (Ctrl+S) keeps them in
  `~/.config/Sangoma Phone/custom.css` (Mac: `~/Library/Application Support/Sangoma Phone/custom.css`),
  which is applied at every start and after reloads. **Revert** discards unsaved changes, and closing
  or quitting with unsaved changes asks first. An automatic restart for an app update waits while
  there are unsaved changes. Web pages shown inside the app (single sign-on, meetings) are never
  restyled.
- **Themes:** the *Theme* list has complete themes (currently *Agile (dark)*); *Use* loads one into the
  editor with a live preview, *Save* keeps it. Add more as `presets/<name>.css` with a
  `Preset: <name>` line in its first comment.
- **App's default CSS → Copy / Download…** gives you the styles the app ships with (about 400 KB, read
  from its open windows, repeated rules listed once). Search it for the part you want to restyle, then
  put only your changed rule into Custom CSS. The app's class names are plain and usable.
- **Template → Insert / Copy / Download…** gives you a short, commented starting point: the default
  font and colours, and ready-to-uncomment examples (font, overall zoom, title bar colour, call
  buttons, scrollbars, a quick dark mode).
- **Load file…** (or drop a `.css` file on the editor) loads a stylesheet someone shared with you.
  **Your CSS → Copy / Download…** shares yours.

## Back to the default look

If your CSS breaks something: the editor's **Reset to default**, **tray icon → Plugins → Reset look to
default** (a native menu, so it works even if your CSS hides the window's controls), or run
`sangoma-phone --reset-custom-css` (also works while the app is running). Your CSS is kept as
`custom.css.bak`. `sangoma-phone --no-custom-css` starts once without applying it. Switching the
plugin off also shows the default look; `custom.css` stays where it is.

## Files

| File | What it is |
| --- | --- |
| `main.js` | The plugin: applies `custom.css` to the app's pages, serves the editor |
| `editor/editor.html` | The editor page, shown inside the main window from its navigation bar |
| `lib/format.js` | Pure helpers: collecting and formatting the app's default CSS, the Mac template |
| `template.css`, `presets/` | The commented template and the ready-made themes |

Tests: `node --test tests/`
