# Custom CSS for Sangoma Phone

A plugin for the unofficial Sangoma Phone builds that have a **Plugins** page
([sangoma-phone-linux](https://github.com/BocajBot/sangoma-phone-linux), plugin API 4 or later). It
restyles the app: **Custom CSS** at the foot of the app's navigation bar (or ☰ / tray / Sangoma Phone
menu → Plugins → Custom CSS…) opens a CSS editor that previews changes live, and a **visual editor**
where you point at parts of the app to move, size, recolour, hide or replace them, and add your own.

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

## Visual editor

**Open visual editor** on the Custom CSS page (or Plugins → Visual editor…) puts a panel over the app's
main window. Changes show at once; **Save** keeps them, **Close** leaves (asking first if something is
unsaved), **Undo** / Ctrl+Z steps back.

- **Select:** point at a part of the app and click it. While selecting, clicks don't reach the app;
  **Use the app** lets them through, to open another screen or a call, then switch back to **Select**.
  **Outer part** / **Inner part** step to what the selection sits in or holds. The selection is a CSS
  selector you can edit; **All like it** applies the changes to every part of the same kind (all rows
  of a list, say).
- **Move:** drag the selection, use the arrow keys (Shift: 10 px), or type x/y. The part is moved on
  screen; the space it had in the app's layout stays.
- **Size:** drag the handles of the selection, or type width/height.
- **Colour:** background, text and border. **×** goes back to the app's own colour.
- **Hide it** (or Delete) removes it. Hidden parts are in the **Changes** list, to show them again.
- **Replace with file…** shows a picture (PNG, JPEG, GIF, WebP, SVG) or an HTML file in its place, at
  its size. The part is still there, invisible, so clicking where it is still works.
- **Download…** saves the part as a web page with the app's styles for it. Open it in a browser, change
  it, then use it with **Replace with file…**.
- **Add:** text, a picture or an HTML file, placed on the selected part (shown whenever that part is,
  so on its screen only) or on the window when nothing is selected. Added things are drawn over the
  app and let clicks through.

HTML files are shown sandboxed: their scripts don't run and they can't reach the app. Files can be up
to 3 MB each. The changes are kept in `custom-design.json` next to `custom.css`; **Clear visual
changes** on the Custom CSS page removes them (kept as `custom-design.json.bak`). They are applied to
the main window only. A part is found again by its selector, so after an app update that renames
things, a change may no longer find its part: select it again.

## CSS editor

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
`custom.css.bak` and your visual changes as `custom-design.json.bak`. `sangoma-phone --no-custom-css`
starts once without applying either. Switching the plugin off also shows the default look; the files
stay where they are.

## Files

| File | What it is |
| --- | --- |
| `main.js` | The plugin: applies `custom.css` and the visual changes, serves the editors |
| `page/designer.js` | The visual editor, run inside the app's main page |
| `page/runtime.js` | Draws added parts and replacements over the app's main page |
| `lib/design.js` | Pure helpers: checking the visual changes and turning them into CSS |
| `editor/editor.html` | The editor page, shown inside the main window from its navigation bar |
| `lib/format.js` | Pure helpers: collecting and formatting the app's default CSS, the Mac template |
| `template.css`, `presets/` | The commented template and the ready-made themes |

Tests: `node --test tests/`
