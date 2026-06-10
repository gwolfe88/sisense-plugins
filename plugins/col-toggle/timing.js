// Centralized timing and layout constants. Every magic number that
// previously lived inline in col-toggle.js is collected here so it
// can be tuned in one place and grepped without re-reading the file.
(function () {
    'use strict';

    const root = window.SisenseLib = window.SisenseLib || {};

    root.timing = Object.freeze({
        // Sisense fires widgetinitialized before the DataTables DOM is
        // painted. MutationObserver cannot fully replace this delay;
        // 600ms is empirically reliable in our environment.
        INIT_DELAY_MS: 600,

        // Debounce window between rapid scheduleInit() calls from the
        // MutationObserver (pagination, filter updates, row renders).
        SCHEDULE_DEBOUNCE_MS: 100,

        // Wait for browser reflow after clearing inline widths before
        // reading natural offsetWidths. A single rAF is not enough —
        // the browser needs a full layout pass.
        REFLOW_WAIT_MS: 200,

        // Delay before focusing the search input after dropdown opens,
        // to let the browser finish positioning + opacity animation.
        FOCUS_DELAY_MS: 50,

        // CSV export request timeout. Long enough for large exports,
        // short enough that a hung request doesn't sit forever.
        EXPORT_TIMEOUT_MS: 120000,

        // Floor for measured column widths — DataTables can return 0
        // for offscreen columns and we don't want zero-width cells.
        MIN_COL_WIDTH_PX: 80,

        // Fixed dropdown width. Keep in sync with .col-toggle-dropdown
        // CSS — the value is used to keep the dropdown inside the
        // viewport when the toggle button is near the right edge.
        DROPDOWN_WIDTH_PX: 280,

        // Right-edge gap when repositioning dropdown to fit viewport.
        DROPDOWN_VIEWPORT_PAD_PX: 16,

        // Vertical gap between toggle button and dropdown top edge.
        DROPDOWN_VERTICAL_GAP_PX: 4,

        // Extra width added to scrollHeadInner to account for the
        // vertical scrollbar that DataTables adds to the body table.
        SCROLLBAR_PAD_PX: 9,

        // Dropdown maxHeight as fraction of viewport height.
        MAX_DROPDOWN_HEIGHT_RATIO: 0.80
    });
})();
