// Per-widget localStorage helpers. Generic — any plugin can use this
// to persist preferences keyed by widget OID.
(function () {
    'use strict';

    const root = window.SisenseLib = window.SisenseLib || {};
    const log = root.log;

    const SCOPE = 'widget-prefs';

    function isPlainObject(v) {
        return v !== null && typeof v === 'object' && !Array.isArray(v);
    }

    // Load a JSON object from localStorage. Returns {} when:
    //   - the key is missing
    //   - the value is not valid JSON
    //   - the parsed value is not a plain object
    //   - localStorage throws (private browsing, quota, disabled)
    // Never throws.
    function load(key) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            if (!isPlainObject(parsed)) return {};
            return parsed;
        } catch (e) {
            log.warn(SCOPE, 'load(' + key + ') failed', e);
            return {};
        }
    }

    // Save a JSON-serializable object. Returns true on success, false
    // on failure. Callers should treat false as a non-fatal warning.
    function save(key, obj) {
        try {
            localStorage.setItem(key, JSON.stringify(obj));
            return true;
        } catch (e) {
            log.warn(SCOPE, 'save(' + key + ') failed', e);
            return false;
        }
    }

    // Convention: callers namespace their own keys, e.g.
    //   keyFor('col-visibility', widget.oid) -> 'col-visibility-<oid>'
    function keyFor(scope, oid) {
        return scope + '-' + oid;
    }

    root.prefs = { load, save, keyFor };
})();
