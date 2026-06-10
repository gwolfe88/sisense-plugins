// Thin wrappers around Sisense REST endpoints and the private prism
// globals. Centralizing them means future plugins do not re-derive
// URL shapes, and a Sisense upgrade that breaks $$widgets / $$items
// is a one-file fix instead of a grep-and-patch across plugins.
(function () {
    'use strict';

    const root = window.SisenseLib = window.SisenseLib || {};
    const log = root.log;

    const SCOPE = 'sisense-api';

    function isEditMode() {
        const dragger = document.querySelector('widget-dragger');
        if (dragger) {
            return (dragger.className || '').indexOf('wd-viewonly') === -1;
        }
        return !!(
            document.querySelector('.dashboard-editing') ||
            document.querySelector('.sis-scope.editing') ||
            document.querySelector('[class*="edit-mode"]')
        );
    }

    function widgetUrl(dashOid, widgetOid) {
        return '/api/v1/dashboards/' + encodeURIComponent(dashOid) +
               '/widgets/' + encodeURIComponent(widgetOid);
    }

    async function getWidget(dashOid, widgetOid) {
        const r = await fetch(widgetUrl(dashOid, widgetOid), { credentials: 'include' });
        if (!r.ok) {
            throw new Error('GET widget ' + widgetOid + ' failed: HTTP ' + r.status);
        }
        return r.json();
    }

    async function patchWidgetStyle(dashOid, widgetOid, newStyle) {
        const r = await fetch(widgetUrl(dashOid, widgetOid), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ style: newStyle })
        });
        if (!r.ok) {
            throw new Error('PATCH widget ' + widgetOid + ' failed: HTTP ' + r.status);
        }
        return r.json();
    }

    // Read a single style flag. Rejects on HTTP failure so callers can
    // distinguish "flag is false" from "could not check".
    async function getStyleFlag(dashOid, widgetOid, key) {
        const widget = await getWidget(dashOid, widgetOid);
        return !!(widget.style && widget.style[key]);
    }

    // Read-modify-write a single style flag. Best-effort optimistic
    // concurrency — Sisense does not support ETags so two concurrent
    // PATCHes from different sessions can clobber each other's changes
    // on other style keys. Accepted risk; same as the original.
    async function setStyleFlag(dashOid, widgetOid, key, value) {
        const widget = await getWidget(dashOid, widgetOid);
        const newStyle = Object.assign({}, widget.style, { [key]: value });
        return patchWidgetStyle(dashOid, widgetOid, newStyle);
    }

    // Safe accessor — returns null when prism or activeDashboard is
    // not ready yet (e.g. during a dashboard transition).
    function getActiveDashboardOid() {
        try {
            return prism.activeDashboard ? prism.activeDashboard.oid : null;
        } catch (e) {
            log.warn(SCOPE, 'getActiveDashboardOid failed', e);
            return null;
        }
    }

    function getActiveDashboardMeta() {
        try {
            const d = prism.activeDashboard;
            if (!d) return null;
            return { id: d.id, oid: d.oid, title: d.title || '' };
        } catch (e) {
            log.warn(SCOPE, 'getActiveDashboardMeta failed', e);
            return null;
        }
    }

    // prism.activeDashboard.widgets.$$widgets — private API, no
    // official alternative. Wrapped so the failure mode is "null
    // returned" instead of an uncaught throw.
    function findActiveWidget(widgetOid) {
        try {
            const widgets = prism.activeDashboard.widgets.$$widgets;
            if (!widgets) return null;
            for (const w of widgets) {
                if (w.oid === widgetOid) return w;
            }
            return null;
        } catch (e) {
            log.warn(SCOPE, 'findActiveWidget failed', e);
            return null;
        }
    }

    // prism.activeDashboard.filters.$$items — private API.
    function getDashboardFilters() {
        try {
            return prism.activeDashboard.filters.$$items || [];
        } catch (e) {
            log.warn(SCOPE, 'getDashboardFilters failed', e);
            return [];
        }
    }

    root.api = {
        isEditMode,
        getWidget,
        patchWidgetStyle,
        getStyleFlag,
        setStyleFlag,
        getActiveDashboardOid,
        getActiveDashboardMeta,
        findActiveWidget,
        getDashboardFilters
    };
})();
