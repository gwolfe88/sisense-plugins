// Intrinsic-width manager for DataTables split-scroll tables inside
// Sisense table widgets.
//
// Design: each column is exactly as wide as its content. Visibility
// changes never affect other columns. No scaling, no redistribution.
// Horizontal overflow is accepted. User column resizing is disabled
// in CSS (see col-toggle.css) because DataTables' resize math reads
// stale sWidth values from hidden columns and produces table widths
// in the tens of thousands of pixels.
//
// Two-phase measurement:
//   1. clear forced inline widths, set whiteSpace:nowrap, await reflow
//   2. read natural offsetWidths, lock, sync DataTables sWidth, apply
(function () {
    'use strict';

    const root = window.SisenseLib = window.SisenseLib || {};
    const log = root.log;
    const timing = root.timing;

    const SCOPE = 'dt-width';

    // Return the DataTables split-scroll DOM layers from a container.
    // Returns null if any required layer is missing — caller should
    // treat that as "table not built yet, try again later".
    function getTableEls(container) {
        if (!container) return null;
        const headTable = container.querySelector('.dataTables_scrollHead table');
        const bodyTable = container.querySelector('.dataTables_scrollBody table');
        const scrollHeadInner = container.querySelector('.dataTables_scrollHeadInner');
        if (!headTable || !bodyTable || !scrollHeadInner) return null;
        return {
            container,
            headTable,
            bodyTable,
            scrollHeadInner,
            scrollArea: container.querySelector('.dataTables_scroll')
        };
    }

    function clearInlineWidths(els) {
        const cells = [
            ...els.headTable.querySelectorAll('thead th'),
            ...els.bodyTable.querySelectorAll('thead th'),
            ...els.bodyTable.querySelectorAll('tbody td')
        ];
        for (const cell of cells) {
            cell.style.width = '';
            cell.style.minWidth = '';
        }
        els.headTable.style.width = 'auto';
        els.bodyTable.style.width = 'auto';
        els.scrollHeadInner.style.width = 'auto';
        els.headTable.style.tableLayout = 'auto';
        els.bodyTable.style.tableLayout = 'auto';
    }

    function setNowrap(els, on) {
        const value = on ? 'nowrap' : '';
        for (const th of els.headTable.querySelectorAll('th')) {
            th.style.whiteSpace = value;
        }
        for (const td of els.bodyTable.querySelectorAll('td')) {
            td.style.whiteSpace = value;
        }
    }

    // Width for one visible column position = max(header, widest cell).
    // Measured while whiteSpace:nowrap is still active so DataTables'
    // container width constraint doesn't squish the result.
    function measureVisibleColumn(els, visiblePos) {
        const th = els.headTable.querySelectorAll('thead th')[visiblePos];
        const headerW = th ? (th.offsetWidth || timing.MIN_COL_WIDTH_PX) : timing.MIN_COL_WIDTH_PX;
        let maxCellW = 0;
        for (const row of els.bodyTable.querySelectorAll('tbody tr')) {
            const td = row.querySelectorAll('td')[visiblePos];
            if (td && td.offsetWidth > maxCellW) maxCellW = td.offsetWidth;
        }
        return Math.max(headerW, maxCellW, timing.MIN_COL_WIDTH_PX);
    }

    // DataTables stores its own width state in aoColumns[i].sWidth and
    // reads it back during any resize interaction. Keep it in sync with
    // our locked values so a resize never sees stale data. Hidden cols
    // get 0px so they contribute nothing to the table-width sum.
    function syncInternalSWidth(dt, lockedWidths) {
        try {
            const settings = dt.settings()[0];
            dt.columns().every(function (colIdx) {
                if (!settings.aoColumns[colIdx]) return;
                const w = lockedWidths.get(colIdx);
                const px = w ? (w + 'px') : '0px';
                settings.aoColumns[colIdx].sWidth = px;
                settings.aoColumns[colIdx].sWidthOrig = px;
            });
        } catch (e) {
            log.warn(SCOPE, 'syncInternalSWidth failed', e);
        }
    }

    // Apply locked widths 1:1 across head th, body sync-th, body td.
    // Same value at all three sites guarantees head/body alignment.
    function applyLockedWidthsToDOM(dt, els, lockedWidths) {
        const visMap = dt.columns().visible().toArray();
        const headThs = els.headTable.querySelectorAll('thead th');
        const bodyHiddenThs = els.bodyTable.querySelectorAll('thead th');
        let visiblePos = 0;
        let total = 0;

        dt.columns().every(function (colIdx) {
            if (!visMap[colIdx]) return;
            const w = lockedWidths.get(colIdx);
            if (w) {
                if (headThs[visiblePos]) headThs[visiblePos].style.width = w + 'px';
                if (bodyHiddenThs[visiblePos]) bodyHiddenThs[visiblePos].style.width = w + 'px';
                total += w;
            }
            visiblePos++;
        });

        for (const row of els.bodyTable.querySelectorAll('tbody tr')) {
            const tds = row.querySelectorAll('td');
            let tdPos = 0;
            dt.columns().every(function (colIdx) {
                if (!visMap[colIdx]) return;
                const w = lockedWidths.get(colIdx);
                if (w && tds[tdPos]) tds[tdPos].style.width = w + 'px';
                tdPos++;
            });
        }

        const totalPx = total + 'px';
        els.headTable.style.width = totalPx;
        els.bodyTable.style.width = totalPx;
        els.scrollHeadInner.style.width = (total + timing.SCROLLBAR_PAD_PX) + 'px';
    }

    // Factory returning a per-widget width manager. State is closed
    // over so multiple widgets cannot share lockedWidths by accident.
    //
    // opts.getContainer() — returns the widget container, or null
    // opts.getDataTable() — returns the DataTables instance, or null
    function createManager(opts) {
        const lockedWidths = new Map();
        const getContainer = opts.getContainer;
        const getDataTable = opts.getDataTable;

        function measureAndLock(callback) {
            const dt = getDataTable();
            const els = getTableEls(getContainer());
            if (!dt || !els) {
                if (callback) callback();
                return;
            }

            if (els.scrollArea) els.scrollArea.style.visibility = 'hidden';
            clearInlineWidths(els);
            setNowrap(els, true);

            // setTimeout (not rAF) — we need a layout pass that
            // includes our 'auto' table widths, not just a paint.
            setTimeout(function () {
                try {
                    finishMeasure(callback);
                } catch (e) {
                    log.error(SCOPE, 'measureAndLock failed', e);
                    if (callback) callback();
                }
            }, timing.REFLOW_WAIT_MS);
        }

        function finishMeasure(callback) {
            const els = getTableEls(getContainer());
            const dt = getDataTable();
            if (!els || !dt) {
                if (callback) callback();
                return;
            }

            lockedWidths.clear();
            const visMap = dt.columns().visible().toArray();
            let visiblePos = 0;
            dt.columns().every(function (colIdx) {
                if (!visMap[colIdx]) return;
                lockedWidths.set(colIdx, measureVisibleColumn(els, visiblePos));
                visiblePos++;
            });

            setNowrap(els, false);
            syncInternalSWidth(dt, lockedWidths);
            applyLockedWidthsToDOM(dt, els, lockedWidths);

            if (els.scrollArea) els.scrollArea.style.visibility = 'visible';
            if (callback) callback();
        }

        // Release a column's locked width so it is re-measured on the
        // next measureAndLock. Call when a column becomes hidden — its
        // data may change while hidden, so the stored width is stale.
        function releaseColumn(colIdx) {
            lockedWidths.delete(colIdx);
        }

        function reset() {
            lockedWidths.clear();
        }

        return { measureAndLock, releaseColumn, reset };
    }

    root.dtWidth = { createManager };
})();
