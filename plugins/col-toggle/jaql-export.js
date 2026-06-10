// JAQL CSV export. Uses Sisense's native /jaql/csv endpoint so the
// server generates the CSV — much faster than /jaql for large exports.
//
// Filters: dashboard-level only. Sisense's internal filter-panel
// objects carry circular references (parent dashboard pointers,
// observable internals) that crash JSON.stringify; widget-level
// filters must be configured at the dashboard level.
(function () {
    'use strict';

    const root = window.SisenseLib = window.SisenseLib || {};
    const timing = root.timing;

    // Build a JAQL-safe copy of a column or filter source. The
    // whitelist drops any non-data fields and breaks circular refs.
    // Used in three places in the original plugin — extracted here.
    function buildSafeJaql(src) {
        const safe = {
            table: src.table,
            column: src.column,
            dim: src.dim,
            datatype: src.datatype,
            title: src.title
        };
        if (src.filter) safe.filter = src.filter;
        if (src.level) safe.level = src.level;
        if (src.merged) safe.merged = src.merged;
        if (src.isDashboardFilter) safe.isDashboardFilter = src.isDashboardFilter;
        return safe;
    }

    // shortDate produces broken CSV output. MM/dd/yyyy is the safe
    // equivalent. Returns a cloned format object with the
    // substitution applied, or null if the column has no format.
    function safeFormatFor(col) {
        if (!col.format) return null;
        const fmt = JSON.parse(JSON.stringify(col.format));
        if (fmt.mask && fmt.mask.days === 'shortDate') {
            fmt.mask.days = 'MM/dd/yyyy';
        }
        return fmt;
    }

    function buildColumnMetadata(columns) {
        return columns
            .filter(function (col) {
                // Skip columns with no dim — a malformed JAQL object with
                // dim:undefined causes the /jaql/csv endpoint to return a
                // blank file for the entire export rather than just skipping
                // the bad column. Root cause: some widgets use formula-based
                // calculated columns (e.g. avg()) that lack a top-level dim.
                // The correct fix is to replace formula columns with direct
                // column references in the widget editor — Sisense requires
                // an aggregation wrapper on numeric columns in formula context,
                // which causes the CSV endpoint to aggregate all rows into
                // distinct groups. A direct column drag from the Data Browser
                // avoids this entirely.
                const src = col.jaql || col;
                return !!(src.dim);
            })
            .map(function (col) {
                const src = col.jaql || col;
                const item = { jaql: buildSafeJaql(src), panel: 'rows' };
                if (col.instanceid) item.instanceid = col.instanceid;
                if (col.field) item.field = col.field;
                const fmt = safeFormatFor(col);
                if (fmt) item.format = fmt;
                return item;
            });
    }

    // Push standard + cascading dashboard filters as scope items.
    // Deduplicates by (dim + filter fingerprint) — cascading filter
    // levels may also appear as top-level $$items entries.
    function appendFilterScope(metadata, filters) {
        const seen = Object.create(null);

        function add(safeJaql, instanceid) {
            const key = safeJaql.dim + '||' + JSON.stringify(safeJaql.filter);
            if (seen[key]) return;
            seen[key] = true;
            metadata.push({
                jaql: safeJaql,
                panel: 'scope',
                instanceid: instanceid || ''
            });
        }

        for (const f of filters) {
            if (f && f.jaql && f.jaql.dim) {
                add(buildSafeJaql(f.jaql), f.instanceid);
            }
            if (f && f.isCascading && Array.isArray(f.levels)) {
                for (const lvl of f.levels) {
                    if (lvl && lvl.dim) add(buildSafeJaql(lvl), lvl.instanceid);
                }
            }
        }
    }

    function safeFilename(widgetTitle) {
        const cleaned = (widgetTitle || '').replace(/[^a-zA-Z0-9]/g, '');
        return (cleaned || 'export') + '.csv';
    }

    function triggerDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }

    function buildJaqlQuery(widgetMeta, metadata, dashboard, filename) {
        return {
            datasource: widgetMeta.datasource,
            metadata: metadata,
            ungroup: true,
            offset: 0,
            isMaskedResult: true,
            format: 'csv',
            widgetType: 'tablewidget',
            by: 'export',
            dashboard: (dashboard.id || '') + ';' + (dashboard.title || ''),
            isMaskedResponse: true,
            filename: filename,
            download: true,
            count: 0,
            widget: widgetMeta.oid + ';' + (widgetMeta.title || ''),
            culture: 'en-US'
        };
    }

    // Export visible columns of a widget to CSV.
    // Returns a promise. Rejects on network/HTTP failure so the caller
    // can render its own error UI — this library deliberately does
    // NOT call alert() or otherwise touch the user-visible page.
    //
    // opts:
    //   widgetMeta       — Sisense widget object (from findActiveWidget)
    //   visibleColumns   — array of column items to include
    //   dashboard        — { id, title } for the dashboard field
    //   filters          — array of dashboard filter items (optional)
    async function exportToCsv(opts) {
        const widgetMeta = opts.widgetMeta;
        const visibleColumns = opts.visibleColumns;
        const dashboard = opts.dashboard || {};
        const filters = opts.filters || [];

        const metadata = buildColumnMetadata(visibleColumns);
        appendFilterScope(metadata, filters);

        const filename = safeFilename(widgetMeta.title);
        const jaqlQuery = buildJaqlQuery(widgetMeta, metadata, dashboard, filename);

        const fetchOpts = {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'data=' + encodeURIComponent(JSON.stringify(jaqlQuery)),
            credentials: 'include'
        };
        if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
            fetchOpts.signal = AbortSignal.timeout(timing.EXPORT_TIMEOUT_MS);
        }

        const url = '/api/datasources/' +
            encodeURIComponent(widgetMeta.datasource.fullname) + '/jaql/csv';

        const response = await fetch(url, fetchOpts);
        if (!response.ok) {
            throw new Error('JAQL CSV export failed: HTTP ' + response.status);
        }
        const blob = await response.blob();
        triggerDownload(blob, filename);
        return { filename };
    }

    root.jaqlExport = {
        exportToCsv,
        buildSafeJaql,
        safeFilename
    };
})();