# ColumnToggle — Sisense plugin (column selector + CSV export)

Adds a per-column show/hide selector and a fast server-side CSV export to Sisense
**table widgets**. Enabled per widget from the widget kebab menu (edit mode), then exposed
to viewers as a hamburger button (column checklist) and a green Excel button (CSV export).

---

## ⚠️ All source files MUST live flat at the plugin root — do not create subfolders

**Sisense serves plugin files from the plugin root only. It does NOT serve subfolders.**

If you move any `.js`/`.css` into a subfolder, or reference a subfolder path (e.g.
`shared/...`) in [plugin.json](plugin.json), every request for that file **404s**,
`window.SisenseLib` is never created, and the **entire plugin silently fails to load with
no error** — no console exception, no broken-icon, nothing. It just stops working.

This layout was forced by a production incident after the **2026.2.2-c** Sisense upgrade
(**TKT-445856**). The seven source files were deliberately flattened from a previous
`shared/` subfolder structure. **Keep them flat.** Do not "tidy" them into folders.

This is the eager, directory-level guardrail for that silent-breakage pitfall — the
reasoning previously lived only as a comment inside [col-toggle.js](col-toggle.js).

---

## What it does

- **Column selector** — a hamburger button opens a dropdown listing every column with a
  checkbox, a search box, a "Show all / Hide all" toggle, and staged **Apply / Cancel**
  buttons. Changes are staged and only take effect on **Apply**. Visibility is persisted
  in `localStorage`, keyed by widget OID.
- **CSV export** — a green Excel button exports the **currently visible** columns to CSV via
  Sisense's native `/jaql/csv` endpoint (server-generated, so it is fast even for large
  result sets). Dashboard-level filters are included in the export scope.
- **Per-widget enablement** — the feature is off by default. A dashboard editor turns it on
  per widget via the kebab-menu item **"Enable Column Selector"**; the enabled state is
  persisted on the widget's `style` object so it survives reloads and applies for viewers.
- **Intrinsic column widths** — each column is sized to its content; hiding a column never
  resizes the others. User column-resizing is intentionally disabled (see
  [dt-width.js](dt-width.js) and [col-toggle.css](col-toggle.css) for why).

## File layout

Load order is defined by the `source` array in [plugin.json](plugin.json); each library
file registers itself on the shared `window.SisenseLib` namespace, so order matters
(dependencies must load before consumers).

| File | Role |
|---|---|
| [plugin.json](plugin.json) | Sisense plugin manifest — declares the source/style files and load order. |
| [log.js](log.js) | `SisenseLib.log` — scoped, greppable `console.warn/error` wrapper (replaces silent `catch {}`). |
| [timing.js](timing.js) | `SisenseLib.timing` — frozen table of all timing/layout magic numbers (init delays, dropdown sizing, export timeout). |
| [sisense-api.js](sisense-api.js) | `SisenseLib.api` — thin wrappers around Sisense REST endpoints and private `prism` globals (`$$widgets`, `$$items`, edit-mode detection, widget-style read/write). |
| [widget-prefs.js](widget-prefs.js) | `SisenseLib.prefs` — generic per-widget `localStorage` load/save helpers, keyed by OID. Never throws. |
| [jaql-export.js](jaql-export.js) | `SisenseLib.jaqlExport` — builds the JAQL query and downloads the CSV from `/jaql/csv`. |
| [dt-width.js](dt-width.js) | `SisenseLib.dtWidth` — intrinsic-width manager for DataTables split-scroll tables (two-phase measure + lock). |
| [col-toggle.js](col-toggle.js) | Plugin entry point — menu injection, widget lifecycle, dropdown UI, staged-apply logic, event wiring. Owns behavior only. |
| [col-toggle.css](col-toggle.css) | All styling (toolbar buttons, dropdown, checkbox rows, footer). |

## How it works (lifecycle)

1. On `dashboardloaded` → `widgetinitialized`, the plugin checks the widget's persisted
   `style` flag (`xColumnToggleEnabled`) and activates only for enabled table widgets.
2. A `MutationObserver` watches for the DataTables DOM to be painted (Sisense fires
   `widgetinitialized` before the table exists), then builds the toolbar buttons and the
   dropdown. Re-renders (pagination, filter changes) are debounced and skipped when the
   same table element re-appears.
3. The dropdown stages visibility changes; **Apply** commits them to `localStorage` and to
   the DataTable, then re-measures and locks column widths.
4. Export collects visible columns + dashboard filters, posts a JAQL query, and downloads
   the returned CSV blob.

## Known constraints / gotchas

- **Subfolders break everything** — see the guardrail above (TKT-445856).
- **Export filters are dashboard-level only.** Sisense's widget-level filter objects carry
  circular references (parent-dashboard pointers) that crash `JSON.stringify`; widget-scoped
  filters must be promoted to the dashboard level to appear in exports. (See
  [jaql-export.js](jaql-export.js).)
- **Formula/calculated columns are skipped in export.** A JAQL column with no top-level
  `dim` makes `/jaql/csv` return a blank file for the *whole* export. The fix is to use
  direct column references instead of formula columns (`avg()` etc.) in the widget editor.
  (See `buildColumnMetadata` in [jaql-export.js](jaql-export.js).)
- **CSS parser quirks in Sisense:** `border:` shorthand and `:has()` are broken — use
  longhand `border-width/style/color` and avoid `:has()`. (See [col-toggle.css](col-toggle.css).)
- **Column resizing is disabled by design.** DataTables' resize math reads stale `sWidth`
  from hidden columns and can blow table width up to tens of thousands of pixels.

## Installation

Deploy the **entire flat folder** to the Sisense plugins directory (typically
`…/Sisense/PrismWeb/plugins/column_toggle_export/`) so all files sit directly under
`column_toggle_export/`, then refresh the Sisense plugin cache / reload the dashboard.
Do not nest the files.
