// Shared console wrapper for Sisense plugins.
// Replaces silent `catch (e) {}` blocks with scoped, greppable log lines.
(function () {
    'use strict';

    const root = window.SisenseLib = window.SisenseLib || {};

    function format(scope, msg) {
        return '[' + scope + '] ' + msg;
    }

    function emit(level, scope, msg, err) {
        const line = format(scope, msg);
        if (err === undefined) {
            console[level](line);
        } else {
            console[level](line, err);
        }
    }

    root.log = {
        warn(scope, msg, err) { emit('warn', scope, msg, err); },
        error(scope, msg, err) { emit('error', scope, msg, err); }
    };
})();
