// Column Toggle + CSV Export — Sisense plugin.
//
// Adds a kebab-menu item "Enable Column Selector" to table widgets
// (edit mode only). When enabled, injects a hamburger button (column
// show/hide checklist with staged-apply) and an Excel icon (CSV export
// of visible columns). Enabled state is persisted on the widget's
// style object; column visibility is persisted in localStorage keyed
// by widget OID.
//
// Library modules used (sibling files in this plugin folder — Sisense
// does not serve subfolders, so all source files must live at the root):
//   SisenseLib.log         scoped console wrapper
//   SisenseLib.timing      magic-number constants
//   SisenseLib.api         REST helpers + private-API wrappers
//   SisenseLib.prefs       per-widget localStorage helpers
//   SisenseLib.jaqlExport  CSV export against /jaql/csv
//   SisenseLib.dtWidth     intrinsic-width manager for DataTables
//
// See col-toggle.css for styling. The plugin file owns only behavior.

(function () {
    'use strict';

    const { log, timing, api, prefs, jaqlExport, dtWidth } = window.SisenseLib;

    const PLUGIN = 'col-toggle';
    const STYLE_FLAG = 'xColumnToggleEnabled';
    const MENU_CAPTION = 'Enable Column Selector';
    const STORAGE_SCOPE = 'col-visibility';

    // SVG icons. Defined once at module scope rather than rebuilt on
    // every init — these strings never change.
    const SVG_HAMBURGER =
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="2" stroke-linecap="round">' +
        '<line x1="3" y1="6" x2="21" y2="6"/>' +
        '<line x1="3" y1="12" x2="21" y2="12"/>' +
        '<line x1="3" y1="18" x2="21" y2="18"/></svg>';

    const SVG_EXCEL =
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">' +
        '<rect x="2" y="2" width="20" height="20" rx="3" fill="#1D6F42"/>' +
        '<text x="5" y="17" font-family="Arial" font-weight="bold" font-size="13" fill="white">X</text>' +
        '<line x1="13" y1="7" x2="21" y2="7" stroke="white" stroke-width="1.2"/>' +
        '<line x1="13" y1="11" x2="21" y2="11" stroke="white" stroke-width="1.2"/>' +
        '<line x1="13" y1="15" x2="21" y2="15" stroke="white" stroke-width="1.2"/>' +
        '<line x1="17" y1="5" x2="17" y2="19" stroke="white" stroke-width="1.2"/></svg>';

    const initializedWidgets = Object.create(null);
    const observers = Object.create(null);

    // ====================================================================
    // MENU INJECTION
    // ====================================================================

    prism.on('beforewidgetindashboardmenu', onBeforeMenu);

    function onBeforeMenu(ev, args) {
        const widget = args.widget;
        if (!widget || widget.type !== 'tablewidget') return;
        if (!api.isEditMode()) return;
        if (menuItemAlreadyAdded(args.items)) return;

        const isActive = !!initializedWidgets[widget.oid];
        args.items.push({ type: 'separator' });
        args.items.push({
            caption: MENU_CAPTION,
            type: 'check',
            checked: isActive,
            execute: () => toggleEnabled(widget, isActive)
        });
    }

    function menuItemAlreadyAdded(items) {
        return items.some(it => it && it.caption === MENU_CAPTION);
    }

    async function toggleEnabled(widget, currentlyActive) {
        const dashOid = api.getActiveDashboardOid();
        if (!dashOid) {
            log.warn(PLUGIN, 'toggleEnabled: no active dashboard');
            return;
        }
        const newValue = !currentlyActive;
        try {
            await api.setStyleFlag(dashOid, widget.oid, STYLE_FLAG, newValue);
        } catch (e) {
            log.error(PLUGIN, 'persist toggle failed; not updating local state', e);
            return;
        }
        if (newValue) activateForWidget(widget);
        else deactivateForWidget(widget);
    }

    // ====================================================================
    // DASHBOARD + WIDGET LIFECYCLE
    // ====================================================================

    prism.on('dashboardloaded', function (e, args) {
        args.dashboard.on('widgetinitialized', onWidgetInitialized);
    });

    async function onWidgetInitialized(dashboard, wArgs) {
        const widget = wArgs.widget;
        if (!widget || widget.type !== 'tablewidget') return;

        widget.on('destroyed', () => deactivateForWidget(widget));

        const dashOid = api.getActiveDashboardOid();
        if (!dashOid) return;

        try {
            const enabled = await api.getStyleFlag(dashOid, widget.oid, STYLE_FLAG);
            if (enabled) activateForWidget(widget);
        } catch (e) {
            log.warn(PLUGIN, 'checkEnabled failed for ' + widget.oid, e);
        }
    }

    function activateForWidget(widget) {
        if (initializedWidgets[widget.oid]) return;
        initializedWidgets[widget.oid] = true;
        startScript(widget.oid);
    }

    function deactivateForWidget(widget) {
        const oid = widget.oid;
        teardownObserver(oid);
        teardownContainerClasses(oid);
        teardownDropdowns(oid);
        showAllDataTableColumns(oid);
        delete initializedWidgets[oid];
    }

    function teardownObserver(oid) {
        const obs = observers[oid];
        if (!obs) return;
        obs.observer.disconnect();
        if (obs.docClickHandler) document.removeEventListener('click', obs.docClickHandler);
        if (obs.keyHandler) document.removeEventListener('keydown', obs.keyHandler);
        if (obs.initTimer) clearTimeout(obs.initTimer);
        delete observers[oid];
    }

    function teardownContainerClasses(oid) {
        const container = document.querySelector('[widgetid="' + oid + '"]');
        if (!container) return;
        container.classList.remove('col-toggle-no-kebab');
        container.classList.remove('col-toggle-active');
        const stale = [
            'col-toggle-btn', 'col-export-btn', 'col-export-loading',
            'col-export-error', 'col-toggle-overlay'
        ];
        for (const cls of stale) {
            const el = container.querySelector('.' + cls);
            if (el) el.remove();
        }
        for (const el of container.querySelectorAll('.col-toggle-attached')) {
            el.classList.remove('col-toggle-attached');
        }
    }

    function teardownDropdowns(oid) {
        for (const el of document.querySelectorAll('.col-toggle-dropdown-' + oid)) {
            el.remove();
        }
    }

    function showAllDataTableColumns(oid) {
        const container = document.querySelector('[widgetid="' + oid + '"]');
        if (!container) return;
        const bodyTable = container.querySelector('.dataTables_scrollBody table');
        if (!bodyTable || !$.fn.DataTable.isDataTable(bodyTable)) return;
        try {
            const dt = $(bodyTable).DataTable();
            dt.columns().every(function (i) { dt.column(i).visible(true); });
        } catch (e) {
            log.warn(PLUGIN, 'showAllDataTableColumns failed', e);
        }
    }

    // ====================================================================
    // PER-WIDGET CONTEXT + OBSERVER
    // ====================================================================

    function startScript(widgetOid) {
        const storageKey = prefs.keyFor(STORAGE_SCOPE, widgetOid);

        // Per-widget state lives in a single mutable object passed by
        // reference into helpers. Avoids both module globals and the
        // deeply-nested closure-soup of the original initWidget.
        const state = {
            colVisibility: prefs.load(storageKey),
            stagedVisibility: {},
            isInitializing: false,
            initGeneration: 0,
            dt: null,
            totalColumnCount: 0,
            applyBtn: null,
            hasStagedDiff: false,
            docClickHandler: null,
            keyHandler: null,
        };

        const widthMgr = dtWidth.createManager({
            getContainer: () => document.querySelector('[widgetid="' + widgetOid + '"]'),
            getDataTable: () => state.dt
        });

        const ctx = { widgetOid, storageKey, state, widthMgr };
        startObserver(ctx);
        scheduleInit(ctx);
    }

    function startObserver(ctx) {
        // Starts on document.body because the widget container may not
        // exist yet. Re-scopes to the container as soon as we see a
        // dataTables_scrollBody node arrive inside it.
        const observer = new MutationObserver(function (mutations) {
            handleMutations(ctx, observer, mutations);
        });
        observer.observe(document.body, { childList: true, subtree: true });

        observers[ctx.widgetOid] = {
            observer,
            docClickHandler: null,
            keyHandler: null,
            initTimer: null,
            observingBody: true
        };
    }

    function handleMutations(ctx, observer, mutations) {
        for (const mutation of mutations) {
            if (mutation.type !== 'childList') continue;
            if (!mutation.addedNodes || mutation.addedNodes.length === 0) continue;
            for (const node of mutation.addedNodes) {
                processAddedNode(ctx, observer, node);
            }
        }
    }

    function processAddedNode(ctx, observer, node) {
        if (node.nodeType !== 1) return;
        if (!isScrollBodyNode(node)) return;

        const container = document.querySelector('[widgetid="' + ctx.widgetOid + '"]');
        if (!container || !container.contains(node)) return;

        rescopeObserverToContainer(ctx, observer, container);


        scheduleInit(ctx);
    }

    function isScrollBodyNode(node) {
        if (node.className && node.className.includes && node.className.includes('dataTables_scrollBody')) {
            return true;
        }
        return !!(node.querySelector && node.querySelector('.dataTables_scrollBody'));
    }

    function rescopeObserverToContainer(ctx, observer, container) {
        const meta = observers[ctx.widgetOid];
        if (!meta || !meta.observingBody) return;
        observer.disconnect();
        observer.observe(container, { childList: true, subtree: true });
        meta.observingBody = false;
    }

    function scheduleInit(ctx) {
        const meta = observers[ctx.widgetOid];
        if (!meta) return;
        clearTimeout(meta.initTimer);
        meta.initTimer = setTimeout(() => initWidget(ctx), timing.SCHEDULE_DEBOUNCE_MS);
    }

    // ====================================================================
    // INIT WIDGET — flattened into named helpers
    // ====================================================================

    function initWidget(ctx) {
        const state = ctx.state;
        if (state.isInitializing) return;
        state.isInitializing = true;

        // Generation token: setTimeout below captures `generation` and
        // verifies it still matches state.initGeneration before doing
        // any work. A newer initWidget() call increments the counter
        // and supersedes the in-flight one.
        const generation = ++state.initGeneration;

        setTimeout(function () {
            try {
                if (generation !== state.initGeneration) return;
                runInit(ctx);
            } catch (e) {
                log.error(PLUGIN, 'init failed for ' + ctx.widgetOid, e);
            } finally {
                state.isInitializing = false;
            }
        }, timing.INIT_DELAY_MS);
    }

    function runInit(ctx) {
        const container = document.querySelector('[widgetid="' + ctx.widgetOid + '"]');
        if (!container) return;

        const bodyTable = container.querySelector('.dataTables_scrollBody table');
        if (!bodyTable || !$.fn.DataTable.isDataTable(bodyTable)) return;

        const dt = safeGetDataTable(bodyTable);
        if (!dt) return;

        ctx.state.dt = dt;
        ctx.state.totalColumnCount = dt.columns().count();
        ctx.state.stagedVisibility = Object.assign({}, ctx.state.colVisibility);

        const toolbar = getOrCreateToolbar(container);
        if (!toolbar) return;

        clearStaleUI(ctx, container);
        detachDocumentHandlers(ctx.state);

        const widgetMeta = api.findActiveWidget(ctx.widgetOid);

        const buttons = buildToolbarButtons(ctx, widgetMeta);
        const dropdown = buildDropdown(ctx);
        document.body.appendChild(dropdown.el);

        wireToolbarEvents(ctx, buttons, dropdown);
        wireGlobalEvents(ctx, dropdown);

        applyVisibilityToTable(ctx);

        toolbar.appendChild(buttons.toggleBtn);
        toolbar.appendChild(buttons.exportBtn);
        toolbar.appendChild(buttons.loadingEl);
        toolbar.appendChild(buttons.errorEl);

        markToolbarAncestors(toolbar, container);
        container.classList.add('col-toggle-active');
        if (!api.isEditMode()) container.classList.add('col-toggle-no-kebab');

    }

    function safeGetDataTable(bodyTable) {
        try {
            return $(bodyTable).DataTable();
        } catch (e) {
            log.warn(PLUGIN, 'DataTable() call failed', e);
            return null;
        }
    }

    function getOrCreateToolbar(container) {
        const direct = container.querySelector('.widget-toolbar-btns--default')
            || container.querySelector('widget-toolbar')
            || container.querySelector('[class*="widget-header"]');
        if (direct) return direct;

        const existing = container.querySelector('.col-toggle-overlay');
        if (existing) return existing;

        if (getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }
        const overlay = document.createElement('div');
        overlay.className = 'col-toggle-overlay';
        container.appendChild(overlay);
        return overlay;
    }

    function clearStaleUI(ctx, container) {
        for (const cls of ['col-toggle-btn', 'col-export-btn']) {
            const el = container.querySelector('.' + cls);
            if (el) el.remove();
        }
        for (const el of document.querySelectorAll('.col-toggle-dropdown-' + ctx.widgetOid)) {
            el.remove();
        }
    }

    function detachDocumentHandlers(state) {
        if (state.docClickHandler) {
            document.removeEventListener('click', state.docClickHandler);
            state.docClickHandler = null;
        }
        if (state.keyHandler) {
            document.removeEventListener('keydown', state.keyHandler);
            state.keyHandler = null;
        }
    }

    function markToolbarAncestors(toolbar, container) {
        let marker = toolbar;
        while (marker && marker !== container) {
            marker.classList.add('col-toggle-attached');
            marker = marker.parentElement;
        }
    }

    // ====================================================================
    // TOOLBAR BUTTONS
    // ====================================================================

    function buildToolbarButtons(ctx, widgetMeta) {
        const toggleBtn = buildIconButton('col-toggle-btn', 'Toggle columns', SVG_HAMBURGER);
        const exportBtn = buildIconButton('col-export-btn', 'Export to CSV', SVG_EXCEL);
        const loadingEl = buildSpan('col-export-loading', 'Exporting...');
        const errorEl = buildSpan('col-export-error', '');
        errorEl.style.display = 'none';
        errorEl.setAttribute('role', 'alert');

        exportBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (!widgetMeta) {
                log.warn(PLUGIN, 'export click ignored: no widget metadata');
                showExportError(errorEl, 'Widget metadata unavailable');
                return;
            }
            doExport(ctx, widgetMeta, exportBtn, loadingEl, errorEl);
        });

        return { toggleBtn, exportBtn, loadingEl, errorEl };
    }

    function buildIconButton(className, label, svg) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.innerHTML = svg;
        return btn;
    }

    function buildSpan(className, text) {
        const el = document.createElement('span');
        el.className = className;
        el.textContent = text;
        return el;
    }

    function showExportError(errorEl, msg) {
        errorEl.textContent = msg;
        errorEl.style.display = 'inline';
    }

    async function doExport(ctx, widgetMeta, exportBtn, loadingEl, errorEl) {
        exportBtn.classList.add('is-loading');
        exportBtn.disabled = true;
        loadingEl.style.display = 'inline';
        errorEl.style.display = 'none';

        try {
            const visibleColumns = pickVisibleColumns(ctx, widgetMeta);
            const dashboard = api.getActiveDashboardMeta() || { id: '', title: '' };
            await jaqlExport.exportToCsv({
                widgetMeta,
                visibleColumns,
                dashboard,
                filters: api.getDashboardFilters()
            });
        } catch (e) {
            log.error(PLUGIN, 'csv export failed', e);
            const reason = (e && e.message) ? e.message : 'Unknown error';
            showExportError(errorEl, 'Export failed');
            errorEl.title = reason;
        } finally {
            exportBtn.classList.remove('is-loading');
            exportBtn.disabled = false;
            loadingEl.style.display = 'none';
        }
    }

    function pickVisibleColumns(ctx, widgetMeta) {
        const panels = widgetMeta.metadata.panels;
        const colsPanel = panels.find(p => p.name === 'columns');
        if (!colsPanel) return [];
        return colsPanel.items.filter(function (_col, i) {
            return ctx.state.colVisibility[i] !== false;
        });
    }

    // ====================================================================
    // DROPDOWN
    // ====================================================================

    function buildDropdown(ctx) {
        const el = document.createElement('div');
        el.className = 'col-toggle-dropdown col-toggle-dropdown-' + ctx.widgetOid;
        // Inline display/position only — those are computed at runtime.
        // Everything else lives in col-toggle.css.
        el.style.display = 'none';
        el.style.position = 'fixed';
        el.style.zIndex = '99999';
        el.addEventListener('click', e => e.stopPropagation());

        const dropdown = {
            el,
            search: null,
            subtitle: null,
            toggleAllBtn: null,
            applyBtn: null
        };

        el.appendChild(buildDropdownHeader(ctx, dropdown));
        el.appendChild(buildDropdownSearch(dropdown));
        el.appendChild(buildDropdownList(ctx, dropdown));
        el.appendChild(buildDropdownFooter(ctx, dropdown));

        ctx.state.applyBtn = dropdown.applyBtn;
        return dropdown;
    }

    function buildDropdownHeader(ctx, dropdown) {
        const el = document.createElement('div');
        el.className = 'col-dropdown-header';

        const titleBlock = document.createElement('div');
        titleBlock.className = 'col-dropdown-title-block';

        const titleEl = document.createElement('div');
        titleEl.className = 'col-dropdown-title';
        titleEl.textContent = 'Columns';

        const subtitle = document.createElement('div');
        subtitle.className = 'col-dropdown-subtitle';

        titleBlock.appendChild(titleEl);
        titleBlock.appendChild(subtitle);

        const toggleAllBtn = document.createElement('button');
        toggleAllBtn.type = 'button';
        toggleAllBtn.className = 'col-toggle-all-btn';
        toggleAllBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            toggleAllStaged(ctx, dropdown);
        });

        el.appendChild(titleBlock);
        el.appendChild(toggleAllBtn);

        dropdown.subtitle = subtitle;
        dropdown.toggleAllBtn = toggleAllBtn;
        return el;
    }

    function buildDropdownSearch(dropdown) {
        const el = document.createElement('input');
        el.type = 'text';
        el.className = 'col-search-input';
        el.placeholder = 'Search columns...';
        el.setAttribute('aria-label', 'Search columns');
        el.addEventListener('click', e => e.stopPropagation());
        // Input handler is wired in buildDropdownList where we have
        // refs to the list element + no-results element.
        dropdown.search = el;
        return el;
    }

    function buildDropdownList(ctx, dropdown) {
        const list = document.createElement('div');
        list.className = 'col-list';

        const noResults = document.createElement('div');
        noResults.className = 'col-no-results';
        noResults.textContent = 'No columns found';
        list.appendChild(noResults);

        dropdown.search.addEventListener('input', function () {
            const query = this.value.toLowerCase().trim();
            filterColumnList(list, query, noResults);
        });

        for (let i = 0; i < ctx.state.totalColumnCount; i++) {
            const title = $(ctx.state.dt.column(i).header()).text().trim();
            const isVisible = ctx.state.colVisibility[i] !== false;
            list.appendChild(buildCheckboxRow(ctx, dropdown, i, title, isVisible));
        }
        return list;
    }

    function filterColumnList(listEl, query, noResults) {
        let any = false;
        for (const row of listEl.querySelectorAll('.col-checkbox-row')) {
            const label = row.querySelector('.col-checkbox-label');
            if (!label) continue;
            const matches = label.textContent.toLowerCase().indexOf(query) !== -1;
            row.style.display = matches ? '' : 'none';
            if (matches) any = true;
        }
        noResults.style.display = any ? 'none' : 'block';
    }

    function buildCheckboxRow(ctx, dropdown, colIdx, colTitle, isVisible) {
        const row = document.createElement('div');
        row.className = 'col-checkbox-row';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'col-checkbox-input';
        input.checked = isVisible;
        input.dataset.colIndex = String(colIdx);
        input.style.display = 'none';

        const box = document.createElement('div');
        box.className = 'col-checkbox-box';
        if (isVisible) box.classList.add('is-checked');

        const label = document.createElement('span');
        label.className = 'col-checkbox-label';
        // textContent — never innerHTML. Column titles come from the
        // datasource and can include any characters.
        label.textContent = colTitle;

        row.appendChild(input);
        row.appendChild(box);
        row.appendChild(label);

        row.addEventListener('click', function () {
            input.checked = !input.checked;
            ctx.state.stagedVisibility[colIdx] = input.checked;
            updateCheckboxStyle(input);
            updateSubtitle(ctx, dropdown);
            updateApplyBtn(ctx);
        });

        return row;
    }

    function updateCheckboxStyle(input) {
        const parent = input.parentElement;
        if (!parent) return;
        const box = parent.querySelector('.col-checkbox-box');
        if (!box) return;
        box.classList.toggle('is-checked', input.checked);
    }

    function buildDropdownFooter(ctx, dropdown) {
        const el = document.createElement('div');
        el.className = 'col-dropdown-footer';

        const actions = document.createElement('div');
        actions.className = 'col-footer-actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'col-btn col-btn-secondary';
        cancelBtn.textContent = 'Cancel';
        cancelBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            syncUIToCommittedState(ctx, dropdown);
            closeDropdown(dropdown);
        });

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'col-btn col-btn-primary';
        applyBtn.textContent = 'Apply';
        applyBtn.disabled = true;
        applyBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (!ctx.state.hasStagedDiff) return;
            commitStagedVisibility(ctx);
            closeDropdown(dropdown);
        });

        actions.appendChild(cancelBtn);
        actions.appendChild(applyBtn);
        el.appendChild(actions);

        dropdown.applyBtn = applyBtn;
        return el;
    }

    // ====================================================================
    // STAGED-STATE LOGIC
    // ====================================================================

    function commitStagedVisibility(ctx) {
        ctx.state.colVisibility = Object.assign({}, ctx.state.stagedVisibility);
        prefs.save(ctx.storageKey, ctx.state.colVisibility);
        applyVisibilityToTable(ctx);
    }

    function applyVisibilityToTable(ctx) {
        const dt = ctx.state.dt;
        if (!dt) return;
        dt.columns().every(function (i) {
            const nowVisible = ctx.state.colVisibility[i] !== false;
            const wasVisible = dt.column(i).visible();
            dt.column(i).visible(nowVisible);
            if (wasVisible && !nowVisible) ctx.widthMgr.releaseColumn(i);
        });
        ctx.widthMgr.measureAndLock();
    }

    function syncUIToCommittedState(ctx, dropdown) {
        ctx.state.stagedVisibility = Object.assign({}, ctx.state.colVisibility);
        for (const input of dropdown.el.querySelectorAll('.col-checkbox-input')) {
            const idx = Number(input.dataset.colIndex);
            input.checked = ctx.state.colVisibility[idx] !== false;
            updateCheckboxStyle(input);
        }
        updateSubtitle(ctx, dropdown);
        updateApplyBtn(ctx);
    }

    function toggleAllStaged(ctx, dropdown) {
        const allVisible = countVisible(ctx.state.stagedVisibility, ctx.state.totalColumnCount)
            === ctx.state.totalColumnCount;
        for (let i = 0; i < ctx.state.totalColumnCount; i++) {
            ctx.state.stagedVisibility[i] = !allVisible;
        }
        for (const input of dropdown.el.querySelectorAll('.col-checkbox-input')) {
            const idx = Number(input.dataset.colIndex);
            input.checked = ctx.state.stagedVisibility[idx] !== false;
            updateCheckboxStyle(input);
        }
        updateSubtitle(ctx, dropdown);
        updateApplyBtn(ctx);
    }

    function countVisible(visMap, total) {
        let count = 0;
        for (let i = 0; i < total; i++) {
            if (visMap[i] !== false) count++;
        }
        return count;
    }

    function updateSubtitle(ctx, dropdown) {
        const visible = countVisible(ctx.state.stagedVisibility, ctx.state.totalColumnCount);
        dropdown.subtitle.textContent =
            visible + ' of ' + ctx.state.totalColumnCount + ' visible';
        dropdown.toggleAllBtn.textContent =
            visible === ctx.state.totalColumnCount ? 'Hide all' : 'Show all';
    }

    function updateApplyBtn(ctx) {
        const applyBtn = ctx.state.applyBtn;
        if (!applyBtn) return;
        ctx.state.hasStagedDiff = computeStagedDiff(ctx);
        applyBtn.disabled = !ctx.state.hasStagedDiff;
    }

    function computeStagedDiff(ctx) {
        for (let i = 0; i < ctx.state.totalColumnCount; i++) {
            const committed = ctx.state.colVisibility[i] !== false;
            const staged = ctx.state.stagedVisibility[i] !== false;
            if (committed !== staged) return true;
        }
        return false;
    }

    // ====================================================================
    // EVENT WIRING
    // ====================================================================

    function wireToolbarEvents(ctx, buttons, dropdown) {
        buttons.toggleBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            toggleDropdown(ctx, buttons.toggleBtn, dropdown);
        });
    }

    function toggleDropdown(ctx, anchorBtn, dropdown) {
        const isOpen = dropdown.el.style.display === 'flex';
        syncUIToCommittedState(ctx, dropdown);
        if (isOpen) {
            closeDropdown(dropdown);
            return;
        }
        positionDropdown(anchorBtn, dropdown.el);
        dropdown.el.style.display = 'flex';
        setTimeout(() => dropdown.search.focus(), timing.FOCUS_DELAY_MS);
    }

    function closeDropdown(dropdown) {
        dropdown.el.style.display = 'none';
    }

    function positionDropdown(anchorBtn, dropdownEl) {
        const rect = anchorBtn.getBoundingClientRect();
        dropdownEl.style.maxHeight =
            Math.floor(window.innerHeight * timing.MAX_DROPDOWN_HEIGHT_RATIO) + 'px';
        const maxLeft = window.innerWidth - timing.DROPDOWN_WIDTH_PX - timing.DROPDOWN_VIEWPORT_PAD_PX;
        const left = Math.min(rect.left, maxLeft);
        dropdownEl.style.top = (rect.bottom + timing.DROPDOWN_VERTICAL_GAP_PX) + 'px';
        dropdownEl.style.left = left + 'px';
    }

    function wireGlobalEvents(ctx, dropdown) {
        const state = ctx.state;

        state.docClickHandler = function (e) {
            if (dropdown.el.style.display !== 'flex') return;
            // The dropdown itself stops propagation on its own clicks,
            // so any click that reaches the document is outside.
            syncUIToCommittedState(ctx, dropdown);
            closeDropdown(dropdown);
        };
        document.addEventListener('click', state.docClickHandler);

        state.keyHandler = function (e) {
            if (e.key !== 'Escape') return;
            if (dropdown.el.style.display !== 'flex') return;
            syncUIToCommittedState(ctx, dropdown);
            closeDropdown(dropdown);
        };
        document.addEventListener('keydown', state.keyHandler);

        const meta = observers[ctx.widgetOid];
        if (meta) {
            meta.docClickHandler = state.docClickHandler;
            meta.keyHandler = state.keyHandler;
        }
    }
})();