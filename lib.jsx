// lib.jsx - After Effects scripting helpers (ExtendScript / ES3).
//   #include "/path/to/aectl/lib.jsx"   (not needed under `ae run`, which prepends it)
// Everything lives in the AE namespace. See README.md next to this file.
// Rules this file follows (and your scripts should too):
//   * never "str" + array  (the user's engine overloads + for arrays -> throws). Use AE.str(v).
//   * no ES5+: no let/const/=>/`template`, no [].indexOf/forEach/map, no "".trim, no Object.keys.
//   * reserved words are not allowed as bare keys: write o["in"], {"in": 1}, never o.in.
//   * never app.executeCommand(...).
var AE = (function () {
    var A = {};
    A.VERSION = "1.0";
    A.MAIN = null;                   // main comp name for tree (null: the active comp)

    // ------------------------------------------------------------------ state
    A._buf = [];                     // log lines of the current script
    A._depth = 0;                    // AE.run nesting
    A._undoOpen = false;
    A._runnerLog = null;             // set by the `ae` runner (AE._begin)
    A._userOffset = 0;               // combined-file line offset of the user script
    A._combined = false;
    A.scriptPath = null;             // original script path (set by runner)
    A.scriptDir = null;
    A.tmp = Folder.temp.fsName;      // scratch dir; the runner sets it to $TMPDIR/ae-tools (shell-readable;
                                     // AE's own Folder.temp is .../TemporaryItems, which the shell may not read)
    A.imported = [];                 // FootageItems imported by AE.footage during this script
    A._touched = {};                 // comp id -> CompItem looked up by AE.comp (post-run expression check)

    // ------------------------------------------------------------------ strings
    function pad(n, w) { var s = String(n); while (s.length < w) { s = "0" + s; } return s; }
    A.pad = pad;

    function num(v) {
        if (isNaN(v)) { return "NaN"; }
        var r = Math.round(v * 1000) / 1000;
        if (r === 0) { r = 0; }      // no "-0"
        return String(r);
    }

    function escText(s) {
        return String(s).replace(/\r\n|\r|\n|\u0003/g, "\\r");
    }

    // A layer of any kind. `instanceof Layer`/`AVLayer` cannot tell: in AE 26.5 instanceof matches only the exact class
    // (a TextLayer is not an AVLayer, no layer is a Layer; pitfall 17), so layers are recognised by their comp.
    function isLayer(v) {
        try { return v !== null && typeof v === "object" && !(v instanceof CompItem) && v.containingComp instanceof CompItem && typeof v.index === "number"; } catch (e) { return false; }
    }
    A.isLayer = isLayer;
    // Safe stringify for anything (arrays, host objects, TextDocument, KeyframeEase, Shape...). Never throws.
    A.str = function (v, depth) {
        if (depth === undefined) { depth = 0; }
        try {
            if (v === null) { return "null"; }
            if (v === undefined) { return "undefined"; }
            var t = typeof v;
            if (t === "number") { return num(v); }
            if (t === "string") { return v; }
            if (t === "boolean") { return String(v); }
            if (t === "function") { return "[function]"; }
            if (v instanceof Array) {
                if (depth > 4) { return "[...]"; }
                var parts = [];
                for (var i = 0; i < v.length; i++) { parts.push(A.str(v[i], depth + 1)); }
                return "[" + parts.join(",") + "]";
            }
            if (typeof TextDocument !== "undefined" && v instanceof TextDocument) { return "'" + escText(v.text) + "'"; }
            if (typeof KeyframeEase !== "undefined" && v instanceof KeyframeEase) { return "ease(" + num(v.speed) + "," + num(v.influence) + ")"; }
            if (typeof Shape !== "undefined" && v instanceof Shape) { return "Shape(" + v.vertices.length + "v" + (v.closed ? ",closed" : "") + ")"; }
            if (typeof MarkerValue !== "undefined" && v instanceof MarkerValue) { return "Marker('" + escText(v.comment) + "')"; }
            if (typeof Property !== "undefined" && (v instanceof Property || v instanceof PropertyGroup)) { return "<prop " + v.name + " (" + v.matchName + ")>"; }
            if (isLayer(v)) { return "<layer #" + v.index + " " + v.name + ">"; }
            if (typeof Item !== "undefined" && v instanceof Item) { return "<" + v.typeName + " " + v.name + " id=" + v.id + ">"; }
            if (t === "object") {
                if (depth > 3) { return "{...}"; }
                var kv = [];
                for (var k in v) {
                    if (!v.hasOwnProperty || v.hasOwnProperty(k)) {
                        var sv;
                        try { sv = A.str(v[k], depth + 1); } catch (e1) { sv = "?"; }
                        kv.push(k + ":" + sv);
                    }
                }
                return "{" + kv.join(", ") + "}";
            }
            return String(v);
        } catch (e) {
            try { return "<" + String(v) + ">"; } catch (e2) { return "<?>"; }
        }
    };

    // ------------------------------------------------------------------ logging
    // log(a, b, c) -> one line "a b c" (each arg through AE.str). Multi-line strings become multiple lines.
    A.log = function () {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) { parts.push(A.str(arguments[i])); }
        var lines = parts.join(" ").split(/\r\n|\r|\n/);
        for (var j = 0; j < lines.length; j++) { A._buf.push(lines[j]); }
    };
    A.warn = function () {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) { parts.push(A.str(arguments[i])); }
        A._buf.push("WARN " + parts.join(" "));
    };

    function baseName(p) { p = String(p); var i = p.lastIndexOf("/"); return i >= 0 ? p.substr(i + 1) : p; }

    // "where" an exception happened, mapped back to the original script when run through `ae run`.
    A._where = function (e) {
        var line = e.line;
        if (line === undefined || line === null) { return "?"; }
        if (A._combined) {
            if (line > A._userOffset) { return baseName(A.scriptPath || "script") + ":" + (line - A._userOffset); }
            return "lib.jsx:" + line;
        }
        return (e.fileName ? baseName(e.fileName) : "?") + ":" + line;
    };
    A.errText = function (e) {
        return (e && e.message !== undefined ? e.message : A.str(e)) + " @ " + A._where(e);
    };

    A._write = function (path, lines) {
        var f = new File(path);
        if (f.parent && !f.parent.exists) { f.parent.create(); }
        var tmp = new File(path + ".part");
        if (tmp.exists) { tmp.remove(); }
        tmp.encoding = "UTF-8";
        tmp.lineFeed = "Unix";        // default on macOS is CR -> "run-together" lines
        if (!tmp.open("w")) { throw new Error("cannot write log " + path); }
        tmp.write(lines.join("\n") + "\n");
        tmp.close();
        if (f.exists) { f.remove(); }
        if (!tmp.rename(baseName(path))) {   // atomic-ish: the log appears complete
            f.encoding = "UTF-8"; f.lineFeed = "Unix"; f.open("w"); f.write(lines.join("\n") + "\n"); f.close();
            tmp.remove();
        }
    };
    A.writeText = function (path, text) {
        var f = new File(path);
        if (f.parent && !f.parent.exists) { f.parent.create(); }
        f.encoding = "UTF-8"; f.lineFeed = "Unix";
        if (!f.open("w")) { throw new Error("cannot write " + path); }
        f.write(text); f.close();
        return f.fsName;
    };

    // ------------------------------------------------------------------ runner
    // AE.run(name, [logPath], fn, [opts]) - suppress dialogs + one undo group + try/catch + UTF-8 log.
    //   fn(log) receives AE.log.  Errors -> "ERR <message> @ file:line", then "FAILED name"; else "DONE name".
    //   opts.undo=false -> no undo group. Nested calls: own try/catch, but no second undo group
    //   (the outer one covers it) and no log write. Under `ae run` the runner writes the log;
    //   standalone without logPath -> AE.tmp/ae_run.log.
    //   The undo step is logged as "UNDO <name>". opts.rollback (default under `ae run`/`ae eval`): when fn throws,
    //   the step is undone at once, so a failed run leaves nothing behind. That is safe only right here: while the
    //   script runs, nobody else can add an undo step, and a folder added and removed at the start makes sure the
    //   group is never empty (undoing an empty group would take back the step before it, e.g. the user's).
    A.run = function (name, logPath, fn, opts) {
        if (typeof logPath === "function") { opts = fn; fn = logPath; logPath = null; }
        opts = opts || {};
        var outer = A._depth === 0;
        var undo = opts.undo !== false && !A._undoOpen;
        var ret, t0 = new Date().getTime(), ok = true;
        var step = String(name), rollback = undo && (opts.rollback !== undefined ? opts.rollback === true : A._rollback === true);
        A._depth++;
        if (outer) { app.beginSuppressDialogs(); }
        if (undo) { app.beginUndoGroup(step); A._undoOpen = true; }
        if (rollback) { app.project.items.addFolder("__ae_rollback_guard").remove(); }
        try {
            ret = fn(A.log);
        } catch (e) {
            ok = false;
            A._buf.push("ERR " + A.errText(e));
        }
        if (undo) {
            try { app.endUndoGroup(); } catch (e2) { A._buf.push("ERR endUndoGroup " + e2.message); }
            A._undoOpen = false;
            if (!ok && rollback) {
                app["executeCommand"](16);   // Edit > Undo; the lint forbids executeCommand in scripts, this is the one checked use
                A._buf.push("ROLLED BACK " + step);
            } else {
                A._buf.push("UNDO " + step);
            }
        }
        if (outer) { try { app.endSuppressDialogs(false); } catch (e3) { } }
        A._depth--;
        if (!opts.silent) { A._buf.push((ok ? "DONE " : "FAILED ") + name + " (" + (new Date().getTime() - t0) + " ms)"); }
        if (logPath) {
            A._write(logPath, A._buf);
        } else if (outer && !A._runnerLog) {
            A._write(A.tmp + "/ae_run.log", A._buf);
        }
        return ret;
    };
    // Read-only variant: same, but no undo group (does not clutter the user's Cmd+Z history).
    A.peek = function (name, logPath, fn) {
        if (typeof name === "function") { return A.run("peek", null, name, { undo: false }); }
        if (typeof logPath === "function") { return A.run(name, null, logPath, { undo: false }); }
        return A.run(name, logPath, fn, { undo: false });
    };

    // hooks used by the `ae` CLI wrapper
    A._begin = function (logPath, scriptPath, userOffset, tmp, rollback) {
        if (tmp) { A.tmp = tmp; }
        A._rollback = rollback === true;
        A._buf = []; A._depth = 0; A._undoOpen = false; A.imported = []; A._touched = {};
        A._runnerLog = logPath; A._combined = true; A._userOffset = userOffset;
        A.scriptPath = scriptPath;
        A.scriptDir = scriptPath ? String(scriptPath).replace(/\/[^\/]*$/, "") : null;
    };
    A._fatal = function (e) {
        A._buf.push("ERR uncaught: " + A.errText(e));
        try { app.endSuppressDialogs(false); } catch (e2) { }
    };
    A._end = function () {
        if (A._runnerLog) { A._write(A._runnerLog, A._buf); }
    };

    // ------------------------------------------------------------------ lookup
    A.items = function (type) {
        var out = [];
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            if (!type || it instanceof type) { out.push(it); }
        }
        return out;
    };
    // all comps, optionally only those named `name`
    A.comps = function (name) {
        var all = A.items(CompItem), out = [];
        for (var i = 0; i < all.length; i++) { if (name === undefined || all[i].name === name) { out.push(all[i]); } }
        return out;
    };
    // the active comp (timeline/viewer in front); throws when the active item is not a comp
    A.active = function () {
        var c = app.project.activeItem;
        if (!(c instanceof CompItem)) { throw new Error("no active comp: click the comp's timeline or viewer in AE, or name the comp"); }
        return c;
    };
    // comp by name (throws if missing or ambiguous) or by numeric id; CompItem passes through; no argument = the active comp
    A.comp = function (name) {
        var c;
        if (name instanceof CompItem) {
            c = name;
        } else if (name === undefined || name === null || name === "") {
            c = A.active();
        } else if (typeof name === "number") {
            c = app.project.itemByID(name);
            if (!(c instanceof CompItem)) { throw new Error("no comp with id " + name); }
        } else {
            var found = A.comps(String(name));
            if (found.length === 0) { throw new Error("comp not found: '" + name + "'"); }
            if (found.length > 1) {
                var ids = [];
                for (var i = 0; i < found.length; i++) { ids.push(found[i].id); }
                throw new Error(found.length + " comps named '" + name + "' (ids " + ids.join(",") + "); use AE.comp(id)");
            }
            c = found[0];
        }
        A._touched[c.id] = c;
        return c;
    };
    // layer by 1-based index or exact name (throws if missing or ambiguous)
    A.layer = function (comp, nameOrIndex) {
        comp = A.comp(comp);
        if (typeof nameOrIndex === "number") {
            if (nameOrIndex < 1 || nameOrIndex > comp.numLayers) { throw new Error("layer index " + nameOrIndex + " out of range in '" + comp.name + "' (1.." + comp.numLayers + ")"); }
            return comp.layer(nameOrIndex);
        }
        var hits = [];
        for (var i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).name === nameOrIndex) { hits.push(i); } }
        if (hits.length === 0) { throw new Error("layer not found: '" + nameOrIndex + "' in '" + comp.name + "'"); }
        if (hits.length > 1) { throw new Error("layer name '" + nameOrIndex + "' is ambiguous in '" + comp.name + "' (indexes " + hits.join(",") + ")"); }
        return comp.layer(hits[0]);
    };
    // layers matching a name, RegExp or function(layer)->bool
    A.layers = function (comp, test) {
        comp = A.comp(comp);
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var L = comp.layer(i);
            if (test === undefined ||
                (typeof test === "string" && L.name === test) ||
                (test instanceof RegExp && test.test(L.name)) ||
                (typeof test === "function" && test(L))) { out.push(L); }
        }
        return out;
    };
    // Copy a layer (into its own comp or another one) and return THE COPY. copyToComp puts the copy at an index
    // that depends on the selection, and the reference you copied from can end up pointing at the copy, so the
    // copy is found by its new layer id instead. o: {name, above: layer|index (default: the source when copying in
    // place, else the top)}. The source layer is left as it was; re-fetch it by name if you need it.
    A.copyLayer = function (layer, comp, o) {
        o = o || {};
        comp = comp ? A.comp(comp) : layer.containingComp;
        var before = {}, i, copy = null;
        for (i = 1; i <= comp.numLayers; i++) { before[comp.layer(i).id] = true; }
        var srcId = layer.id, same = layer.containingComp === comp;
        layer.copyToComp(comp);
        for (i = 1; i <= comp.numLayers; i++) { if (!before[comp.layer(i).id]) { copy = comp.layer(i); break; } }
        if (!copy) { throw new Error("copyLayer: the copy of '" + layer.name + "' did not appear in '" + comp.name + "'"); }
        if (o.name) { copy.name = o.name; }
        var above = o.above !== undefined ? o.above : (same ? app.project.layerByID(srcId) : null);
        if (typeof above === "number") { above = comp.layer(above); }
        if (above && above !== copy) { copy.moveBefore(above); } else if (!above) { copy.moveToBeginning(); }
        return copy;
    };

    // recursive property search by matchName (or display name)
    A.findProp = function (group, matchName) {
        for (var i = 1; i <= group.numProperties; i++) {
            var p = group.property(i);
            if (!p) { continue; }
            if (p.matchName === matchName || p.name === matchName) { return p; }
            if (p.propertyType !== PropertyType.PROPERTY) {
                var r = A.findProp(p, matchName);
                if (r) { return r; }
            }
        }
        return null;
    };
    A.findProps = function (group, matchName, out) {
        out = out || [];
        for (var i = 1; i <= group.numProperties; i++) {
            var p = group.property(i);
            if (!p) { continue; }
            if (p.matchName === matchName || p.name === matchName) { out.push(p); }
            if (p.propertyType !== PropertyType.PROPERTY) { A.findProps(p, matchName, out); }
        }
        return out;
    };
    var TF = {
        anchor: "ADBE Anchor Point", pos: "ADBE Position", position: "ADBE Position",
        x: "ADBE Position_0", y: "ADBE Position_1", z: "ADBE Position_2",
        scale: "ADBE Scale", rot: "ADBE Rotate Z", rotation: "ADBE Rotate Z", opacity: "ADBE Opacity",
        orientation: "ADBE Orientation", rotx: "ADBE Rotate X", roty: "ADBE Rotate Y"
    };
    // transform property: AE.tf(L, "pos"|"anchor"|"scale"|"rot"|"opacity"|"x"|"y"|matchName)
    A.tf = function (layer, key) {
        var mn = TF[key] || key;
        var p = layer.property("ADBE Transform Group").property(mn);
        if (!p) { throw new Error("no transform property '" + key + "' on " + layer.name); }
        return p;
    };
    // property below a layer by path of names or matchNames ("Transform/Position", "Effects/Gaussian Blur/Blurriness",
    // a number for an index), a transform alias ("pos"), or one name/matchName searched recursively. Throws if missing.
    A.prop = function (L, path) {
        if (TF.hasOwnProperty(path)) { return A.tf(L, path); }
        var parts = String(path).split("/"), g = L;
        for (var i = 0; i < parts.length; i++) {
            var next = null;
            try { next = g.property(/^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i]); } catch (e) { }
            if (!next && i === 0) { next = A.findProp(g, parts[i]); }
            if (!next) { throw new Error("no property '" + parts.slice(0, i + 1).join("/") + "' on '" + L.name + "'"); }
            g = next;
        }
        return g;
    };
    // layer that owns a property
    A.layerOf = function (p) { return p.propertyGroup(p.propertyDepth); };
    // "Transform/Position": display names from below the layer down to the property
    A.propPath = function (p) {
        var parts = [p.name];
        for (var i = 1; i < p.propertyDepth; i++) { parts.unshift(p.propertyGroup(i).name); }
        return parts.join("/");
    };
    // calls fn(prop) for every leaf property below a layer or group
    function eachProp(g, fn) {
        for (var i = 1; i <= g.numProperties; i++) {
            var p;
            try { p = g.property(i); } catch (e) { continue; }
            if (!p) { continue; }
            if (p.propertyType === PropertyType.PROPERTY) { fn(p); } else { eachProp(p, fn); }
        }
    }
    // path in the project panel, e.g. "_DELIVERY/Comps"
    A.itemPath = function (item) {
        var parts = [], f = item.parentFolder;
        while (f && f !== app.project.rootFolder) { parts.unshift(f.name); f = f.parentFolder; }
        return parts.join("/");
    };
    // FolderItem by name (optionally inside parent); created if missing
    A.folder = function (name, parent) {
        if (name instanceof FolderItem) { return name; }
        var all = A.items(FolderItem);
        for (var i = 0; i < all.length; i++) {
            if (all[i].name === name && (!parent || all[i].parentFolder === parent)) { return all[i]; }
        }
        var f = app.project.items.addFolder(name);
        if (parent) { f.parentFolder = parent; }
        return f;
    };
    // FootageItem for a file path (matched by file.fsName); imported if missing (into folder if given).
    // o.reload: an existing item re-reads the file (after it was re-encoded or re-exported on disk).
    A.footage = function (path, folder, o) {
        var file = new File(path);
        if (!file.exists) { throw new Error("file not found: " + path); }
        var all = A.items(FootageItem);
        for (var i = 0; i < all.length; i++) {
            if (all[i].file && all[i].file.fsName === file.fsName) {
                A.lastImported = false;
                if (o && o.reload) { all[i].mainSource.reload(); }
                return all[i];
            }
        }
        var it = app.project.importFile(new ImportOptions(file));
        if (folder) { it.parentFolder = A.folder(folder); }
        A.imported.push(it);
        A.lastImported = true;
        return it;
    };

    // ------------------------------------------------------------------ time
    // frame duration of a comp / layer / property / comp name
    A.fd = function (x) {
        if (x instanceof CompItem) { return x.frameDuration; }
        if (typeof x === "string" || typeof x === "number") { return A.comp(x).frameDuration; }
        if (x && x.containingComp) { return x.containingComp.frameDuration; }
        if (x && x.propertyDepth !== undefined) { return x.propertyGroup(x.propertyDepth).containingComp.frameDuration; }
        throw new Error("AE.fd: cannot get frame duration from " + A.str(x));
    };
    A.f = function (c, frames) { return frames * A.fd(c); };            // frames -> seconds
    A.toF = function (c, seconds) { return Math.round(seconds / A.fd(c) * 1000) / 1000; }; // seconds -> frames
    A.frames = A.toF;

    // Trim a layer to comp frames [inF, outF). null leaves a side unchanged. Retries 3x; WARN + false if it won't stick.
    A.trim = function (L, inF, outF) {
        var fd = A.fd(L), tol = fd / 4;
        var a = (inF === null || inF === undefined) ? null : inF * fd;
        var b = (outF === null || outF === undefined) ? null : outF * fd;
        for (var k = 0; k < 3; k++) {
            if (a !== null) {
                if (b !== null && a >= L.outPoint) { L.outPoint = b; }   // moving right past the old out point
                L.inPoint = a;
            }
            if (b !== null) { L.outPoint = b; }
            if ((a === null || Math.abs(L.inPoint - a) < tol) && (b === null || Math.abs(L.outPoint - b) < tol)) { return true; }
        }
        var msg = "trim '" + L.name + "' wanted in=" + A.str(inF) + " out=" + A.str(outF) +
            " got in=" + num(L.inPoint / fd) + " out=" + num(L.outPoint / fd) + " (startTime=" + num(L.startTime / fd) + "f";
        if (L.source && L.source.duration && !L.timeRemapEnabled && L.stretch) {
            msg += ", source spans " + num(L.startTime / fd) + ".." + num((L.startTime + L.source.duration / (L.stretch / 100)) / fd) + "f";
        }
        A.warn(msg + ")");
        return false;
    };
    // move a layer in time by dF comp frames (in/out move with it). Returns new startTime in frames.
    A.shift = function (L, dF) {
        L.startTime = L.startTime + dF * A.fd(L);
        return A.toF(L, L.startTime);
    };
    // "in=.. out=.. st=.." in frames
    A.span = function (L) {
        var fd = A.fd(L);
        return "in=" + num(L.inPoint / fd) + " out=" + num(L.outPoint / fd) + " st=" + num(L.startTime / fd);
    };

    // ------------------------------------------------------------------ colour
    // "#7143EC" / "7143EC" / "#abc" / "#7143ECff" -> [r,g,b] (or [r,g,b,a] with withAlpha). Arrays pass through.
    A.hex = function (h, withAlpha) {
        var c;
        if (h instanceof Array) {
            c = h.slice(0, 3);
            if (withAlpha) { c.push(h.length > 3 ? h[3] : 1); }
            return c;
        }
        var s = String(h).replace(/^#/, "");
        if (s.length === 3) { s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2); }
        if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) { throw new Error("bad hex colour: " + h); }
        c = [parseInt(s.substr(0, 2), 16) / 255, parseInt(s.substr(2, 2), 16) / 255, parseInt(s.substr(4, 2), 16) / 255];
        if (withAlpha) { c.push(s.length === 8 ? parseInt(s.substr(6, 2), 16) / 255 : 1); }
        return c;
    };
    A.toHex = function (rgb) {
        if (!(rgb instanceof Array)) { return A.str(rgb); }
        var s = "#";
        for (var i = 0; i < 3; i++) {
            var v = Math.max(0, Math.min(255, Math.round(rgb[i] * 255))).toString(16).toUpperCase();
            s += (v.length < 2 ? "0" : "") + v;
        }
        return s;
    };

    // ------------------------------------------------------------------ text
    A.textProp = function (L) {
        var g = L.property("ADBE Text Properties");
        if (!g) { throw new Error("'" + L.name + "' is not a text layer"); }
        return g.property("ADBE Text Document");
    };
    function hasExpr(p) {
        try { return p.canSetExpression && p.expressionEnabled && p.expression !== ""; } catch (e) { return false; }
    }
    A.hasExpr = hasExpr;
    // Raw (pre-expression) TextDocument at time t (or of key `key`).
    // AE 2026 IGNORES valueAtTime(t, true) and keyValue() for expression-driven Source Text: both return the
    // post-expression (half-typed) text. So when an expression is on, it is disabled for the read and
    // re-enabled right after (a net-zero, undoable change: use inside AE.run).
    A.textDoc = function (L, t, key) {
        var p = A.textProp(L), on = hasExpr(p), td;
        if (on) { p.expressionEnabled = false; }
        try {
            td = key ? p.keyValue(key) : p.valueAtTime(t === undefined ? 0 : t, false);
        } finally {
            if (on) { p.expressionEnabled = true; }
        }
        return td;
    };
    A.getText = function (L, t) { return A.textDoc(L, t).text; };
    // Expression-safe text/colour change. text=null keeps the text; hexColor optional.
    // Edits the raw source text (expression disabled during the edit, then restored); keeps font,
    // size and tracking. Keyed Source Text: applied to every key.
    A.setText = function (L, text, hexColor) {
        var p = A.textProp(L), on = hasExpr(p);
        function apply(td) {
            var font, size, trk;
            try { font = td.font; size = td.fontSize; trk = td.tracking; } catch (e0) { }
            if (text !== null && text !== undefined) { td.text = String(text); }
            try {
                if (font !== undefined && td.font !== font) { td.font = font; }
                if (size !== undefined && td.fontSize !== size) { td.fontSize = size; }
                if (trk !== undefined && td.tracking !== trk) { td.tracking = trk; }
            } catch (e1) { A.warn("setText style restore '" + L.name + "': " + e1.message); }
            if (hexColor) { td.applyFill = true; td.fillColor = A.hex(hexColor); }
            return td;
        }
        if (on) { p.expressionEnabled = false; }
        try {
            if (p.numKeys > 0) {
                for (var k = 1; k <= p.numKeys; k++) { p.setValueAtKey(k, apply(p.keyValue(k))); }
            } else {
                p.setValue(apply(p.value));
            }
            if (text !== null && text !== undefined) {
                var now = p.numKeys > 0 ? p.keyValue(1).text : p.value.text;
                if (String(now).replace(/\r\n|\n/g, "\r") !== String(text).replace(/\r\n|\n/g, "\r")) {
                    A.warn("setText '" + L.name + "': source text is now '" + escText(now) + "'");
                }
            }
        } finally {
            if (on) { p.expressionEnabled = true; }
        }
        return L;
    };

    // ------------------------------------------------------------------ keys
    var INTERP_NAMES = {};
    INTERP_NAMES[KeyframeInterpolationType.LINEAR] = "linear";
    INTERP_NAMES[KeyframeInterpolationType.BEZIER] = "bezier";
    INTERP_NAMES[KeyframeInterpolationType.HOLD] = "hold";
    A.interpName = function (t) { return INTERP_NAMES[t] || String(t); };
    function interpType(s) {
        if (typeof s === "number") { return s; }
        s = String(s).toLowerCase();
        if (s === "linear" || s === "lin") { return KeyframeInterpolationType.LINEAR; }
        if (s === "hold") { return KeyframeInterpolationType.HOLD; }
        if (s === "bezier" || s === "bez" || s === "ease") { return KeyframeInterpolationType.BEZIER; }
        throw new Error("unknown interpolation '" + s + "' (linear|bezier|hold)");
    }
    // KeyframeEase array of length n from a source array (repeats the first element when the source is shorter)
    function fitEase(arr, n) {
        var out = [];
        for (var i = 0; i < n; i++) {
            var e = arr[Math.min(i, arr.length - 1)];
            out.push(new KeyframeEase(e.speed, Math.max(0.1, Math.min(100, e.influence))));
        }
        return out;
    }
    function easeOf(influence, n, speed) {
        var out = [];
        for (var i = 0; i < n; i++) { out.push(new KeyframeEase(speed || 0, Math.max(0.1, Math.min(100, influence)))); }
        return out;
    }
    function isBez(t) { return t === KeyframeInterpolationType.BEZIER; }

    // Copy interpolation types + temporal ease from srcProp key srcK to prop key k.
    // Dimension mismatch (e.g. spatial Position <- Scale) is handled. k may be "all" (srcK then fixed,
    // or matching index when srcK is omitted).
    A.copyEase = function (prop, k, srcProp, srcK) {
        if (k === "all") {
            for (var i = 1; i <= prop.numKeys; i++) {
                A.copyEase(prop, i, srcProp, srcK === undefined ? Math.min(i, srcProp.numKeys) : srcK);
            }
            return;
        }
        var iIn = srcProp.keyInInterpolationType(srcK), iOut = srcProp.keyOutInterpolationType(srcK);
        prop.setInterpolationTypeAtKey(k, iIn, iOut);
        if (isBez(iIn) || isBez(iOut)) {
            try {
                var n = prop.keyInTemporalEase(k).length;
                prop.setTemporalEaseAtKey(k, fitEase(srcProp.keyInTemporalEase(srcK), n), fitEase(srcProp.keyOutTemporalEase(srcK), n));
            } catch (e) { A.warn("copyEase " + prop.name + " key " + k + ": " + e.message); }
        }
        try {
            prop.setTemporalContinuousAtKey(k, srcProp.keyTemporalContinuous(srcK));
            prop.setTemporalAutoBezierAtKey(k, srcProp.keyTemporalAutoBezier(srcK));
        } catch (e2) { }
    };

    // Set a key at comp frame `frame`. value: hex strings accepted for colour props.
    // opts: interp "linear"|"bezier"|"hold" or [in,out]; ease: influence% or [in%,out%] (speed 0);
    //       like: [srcProp, srcKeyIndex] to copy interpolation+ease. Returns the key index.
    //   List form: AE.key(prop, [[frame, value, opts|ease?], ...], opts) sets several keys; a row's third element is
    //   its own opts (merged over the shared ones) or just its ease. Returns the key indexes.
    A.key = function (prop, frame, value, opts) {
        if (frame instanceof Array) {
            var rows = frame, shared = value || {}, idx = [];
            for (var r = 0; r < rows.length; r++) {
                var o2 = {}, own = rows[r][2], kk;
                for (kk in shared) { if (shared.hasOwnProperty(kk)) { o2[kk] = shared[kk]; } }
                if (own !== undefined && own !== null && typeof own === "object" && !(own instanceof Array)) {
                    for (kk in own) { if (own.hasOwnProperty(kk)) { o2[kk] = own[kk]; } }
                } else if (own !== undefined) { o2.ease = own; }
                idx.push(A.key(prop, rows[r][0], rows[r][1], o2));
            }
            return idx;
        }
        opts = opts || {};
        if (typeof value === "string" && prop.propertyValueType === PropertyValueType.COLOR) { value = A.hex(value, true); }
        var t = frame * A.fd(prop);
        prop.setValueAtTime(t, value);
        var k = prop.nearestKeyIndex(t);
        if (opts.like) {
            A.copyEase(prop, k, opts.like[0], opts.like[1]);
        }
        if (opts.ease !== undefined) {
            var ee = opts.ease instanceof Array ? opts.ease : [opts.ease, opts.ease];
            try {
                var n = prop.keyInTemporalEase(k).length;
                if (opts.interp === undefined) { prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); }
                prop.setTemporalEaseAtKey(k, easeOf(ee[0], n), easeOf(ee[1], n));
            } catch (e) { A.warn("key ease " + prop.name + " @" + frame + ": " + e.message); }
        }
        // after the ease: setting a temporal ease turns a linear/hold side back into bezier
        if (opts.interp !== undefined) {
            var ii = opts.interp instanceof Array ? opts.interp : [opts.interp, opts.interp];
            prop.setInterpolationTypeAtKey(k, interpType(ii[0]), interpType(ii[1]));
        }
        return k;
    };
    // all keys: [{frame, time, value, "in", "out", inEase, outEase}]   (read k["in"], not k.in)
    A.keys = function (prop) {
        var out = [], fd = A.fd(prop);
        for (var k = 1; k <= prop.numKeys; k++) {
            var o = { frame: Math.round(prop.keyTime(k) / fd * 1000) / 1000, time: prop.keyTime(k), index: k };
            try { o.value = prop.keyValue(k); } catch (e) { o.value = null; }
            o["in"] = A.interpName(prop.keyInInterpolationType(k));
            o["out"] = A.interpName(prop.keyOutInterpolationType(k));
            try { o.inEase = prop.keyInTemporalEase(k); o.outEase = prop.keyOutTemporalEase(k); } catch (e2) { }
            out.push(o);
        }
        return out;
    };

    // ------------------------------------------------------------------ footage placement
    // setValue that keeps extra dimensions (z) and gives a clear error when the prop is keyed
    A.set = function (prop, v) {
        if (prop.numKeys > 0) { throw new Error("'" + prop.name + "' has " + prop.numKeys + " keys; use AE.key()"); }
        var cur = prop.value;
        if (typeof v === "number" && cur instanceof Array && prop.matchName === "ADBE Scale") { v = [v, v]; }
        if (v instanceof Array && cur instanceof Array && v.length < cur.length) {
            v = v.slice(0);
            for (var i = v.length; i < cur.length; i++) { v.push(cur[i]); }
        }
        prop.setValue(v);
        return prop;
    };

    // Swap a layer's source to a file (or FootageItem), keeping transforms.
    // o: {folder, anchor:[x,y], scale:n|[x,y], pos:[x,y], start:frame (startTime), inF, outF,
    //     mute:true (audio off), name:"..."|true (true = item name), cover:true|{...AE.cover opts}}
    A.replaceFootage = function (L, pathOrItem, o) {
        o = o || {};
        var item = (typeof pathOrItem === "string") ? A.footage(pathOrItem, o.folder, { reload: o.reload }) : pathOrItem;
        swapSource(L, item);
        if (o.name === true) { L.name = item.name; } else if (o.name) { L.name = o.name; }
        if (o.anchor) { A.set(A.tf(L, "anchor"), o.anchor); }
        if (o.scale !== undefined) { A.set(A.tf(L, "scale"), o.scale); }
        if (o.pos) { A.set(A.tf(L, "pos"), o.pos); }
        if (o.start !== undefined && o.start !== null) { L.startTime = o.start * A.fd(L); }
        if ((o.inF !== undefined && o.inF !== null) || (o.outF !== undefined && o.outF !== null)) { A.trim(L, o.inF, o.outF); }
        if (o.mute && L.hasAudio) { L.audioEnabled = false; }
        if (o.cover) { A.cover(L, o.cover === true ? {} : o.cover); }
        return L;
    };

    // replaceSource that keeps the layer's in/out. A layer that ran to the end of its old source runs to the end of
    // the new one (AE otherwise keeps the old out point, so a longer source is cut off).
    function swapSource(L, item) {
        var fd = A.fd(L), st = L.stretch ? L.stretch / 100 : 1, old = L.source;
        var full = old && old.duration && Math.abs(L.outPoint - (L.startTime + old.duration * st)) < fd / 2;
        var inP = L.inPoint, outP = L.outPoint;
        L.replaceSource(item, false);
        if (full && item.duration) { outP = L.startTime + item.duration * st; }
        if (Math.abs(L.outPoint - outP) > fd / 4 || Math.abs(L.inPoint - inP) > fd / 4) { A.trim(L, inP / fd, outP / fd); }
    }

    // Scale a layer to the minimum that fills the comp (x zoom) and clamp position so no edge shows.
    // o: {zoom:1, scale:minScale% (use max(this,min)), anchor:[x,y], pos:[x,y] desired position,
    //     focus:[sx,sy] source pixel to bring to comp centre, flipX:bool}. Keeps current scale signs (mirroring).
    // Assumes rotation 0. Returns {scale, min, pos}.
    A.cover = function (L, o) {
        o = o || {};
        var comp = L.containingComp, W = comp.width, H = comp.height;
        var src = L.source;
        if (!src || !src.width) { throw new Error("cover: '" + L.name + "' has no sized source"); }
        var par = (src.pixelAspect || 1) / (comp.pixelAspect || 1);
        var w = src.width * par, h = src.height;
        var rot = A.tf(L, "rot");
        if (rot.numKeys === 0 && Math.abs(rot.value) > 0.001) { A.warn("cover: '" + L.name + "' is rotated " + rot.value + "deg; result ignores rotation"); }
        var ap = A.tf(L, "anchor"), sp = A.tf(L, "scale"), pp = A.tf(L, "pos");
        if (o.anchor) { A.set(ap, o.anchor); }
        var anc = ap.value, ax = anc[0] * par, ay = anc[1];
        var cur = sp.value;
        var sgx = cur[0] < 0 ? -1 : 1, sgy = cur[1] < 0 ? -1 : 1;
        if (o.flipX) { sgx = -sgx; }
        var sMin = Math.max(W / w, H / h) * 100;
        var s = Math.max(sMin * (o.zoom || 1), o.scale || 0);
        var sv = [sgx * s, sgy * s];
        if (cur.length > 2) { sv.push(cur[2]); }
        A.set(sp, sv);
        var Sx = sgx * s / 100, Sy = sgy * s / 100;
        var p = pp.value, px = p[0], py = p[1];
        if (o.pos) { px = o.pos[0]; py = o.pos[1]; }
        if (o.focus) { px = W / 2 + (ax - o.focus[0] * par) * Sx; py = H / 2 + (ay - o.focus[1]) * Sy; }
        function clamp(v, anchor, size, S, C) {
            var e1 = -anchor * S, e2 = (size - anchor) * S;
            var lo = Math.min(e1, e2), hi = Math.max(e1, e2);
            return Math.max(C - hi, Math.min(-lo, v));   // v+lo <= 0 and v+hi >= C
        }
        px = clamp(px, ax, w, Sx, W);
        py = clamp(py, ay, h, Sy, H);
        var np = [px, py];
        if (p.length > 2) { np.push(p[2]); }
        A.set(pp, np);
        return { scale: s, min: sMin, pos: [px, py] };
    };

    // ------------------------------------------------------------------ building
    // New comp. o: {w, h, dur (frames), fps, like: comp to copy size/fps/duration/pixel aspect from, folder, bg: hex}.
    A.addComp = function (name, o) {
        o = o || {};
        var like = o.like ? A.comp(o.like) : null;
        var fps = o.fps || (like ? like.frameRate : 25);
        var dur = o.dur !== undefined ? o.dur / fps : (like ? like.duration : 10);
        var c = app.project.items.addComp(String(name), o.w || (like ? like.width : 1920), o.h || (like ? like.height : 1080),
            like ? like.pixelAspect : 1, dur, fps);
        if (o.folder) { c.parentFolder = A.folder(o.folder); } else if (like) { c.parentFolder = like.parentFolder; }
        if (o.bg) { c.bgColor = A.hex(o.bg); }
        return c;
    };
    // Remove comps (by name: every comp with that name), items, folders (with everything in them) or layers.
    // Returns how many things were removed.
    A.remove = function (x) {
        var list = x instanceof Array ? x : [x], n = 0, i, j;
        for (i = 0; i < list.length; i++) {
            var v = list[i];
            if (typeof v === "string") {
                var cs = A.comps(v);
                for (j = 0; j < cs.length; j++) { cs[j].remove(); n++; }
                continue;
            }
            if (v instanceof FolderItem) { for (j = v.numItems; j >= 1; j--) { n += A.remove(v.item(j)); } }
            v.remove(); n++;
        }
        return n;
    };
    // Build a comp again without ever leaving the project half-built. fn(comp) builds into a new comp; if it throws,
    // every item the build added (the new comp, precomps, imported footage, folders) is removed and the old comp is
    // untouched (changes fn made to existing items stay: run with `ae run --rollback` to undo those too). If it succeeds, every layer that used the old comp
    // (anywhere in the project) is switched to the new one, keeping its in/out/start (a layer that ran to the end of
    // the old comp runs to the end of the new one), the old comp is removed, and the new one gets its name.
    // o: AE.addComp options (default: like the old comp), replace: other items of the previous build to remove after
    // a success (comp names, items, folders; resolved before fn runs, so fn's new comps of the same name stay).
    A.rebuild = function (name, o, fn) {
        if (typeof o === "function") { fn = o; o = {}; }
        o = o || {};
        var olds = A.comps(name);
        if (olds.length > 1) { throw new Error("rebuild: comp name '" + name + "' is ambiguous (" + olds.length + " comps)"); }
        var old = olds[0] || null, spec = {}, k, i, j;
        for (k in o) { if (o.hasOwnProperty(k) && k !== "replace") { spec[k] = o[k]; } }
        if (old && !spec.like) { spec.like = old; }
        var extra = [], rep = o.replace ? (o.replace instanceof Array ? o.replace : [o.replace]) : [];
        for (i = 0; i < rep.length; i++) {
            if (typeof rep[i] === "string") { var cs = A.comps(rep[i]); for (j = 0; j < cs.length; j++) { extra.push(cs[j]); } }
            else { extra.push(rep[i]); }
        }
        var before = {};
        for (i = 1; i <= app.project.numItems; i++) { before[app.project.item(i).id] = true; }
        var c = A.addComp(name + " (building)", spec);
        try {
            fn(c);
        } catch (e) {
            // remove everything the build added (comps, footage, folders); changes to existing items stay (--rollback)
            for (i = app.project.numItems; i >= 1; i--) {
                try { if (!before[app.project.item(i).id]) { app.project.item(i).remove(); } } catch (e2) { }
            }
            throw e;
        }
        if (old) {
            var users = old.usedIn;
            for (i = 0; i < users.length; i++) {
                for (j = 1; j <= users[i].numLayers; j++) {
                    var L = users[i].layer(j);
                    if (L.source === old) { swapSource(L, c); }
                }
            }
            old.remove();
        }
        for (i = 0; i < extra.length; i++) { try { A.remove(extra[i]); } catch (e3) { } }
        c.name = String(name);
        return c;
    };

    // Text layer with a style (see AE.textStyle); o.box: [w, h] makes box (paragraph) text; o.pos, o.name.
    A.addText = function (comp, text, o) {
        comp = A.comp(comp);
        o = o || {};
        var L = o.box ? comp.layers.addBoxText(o.box, String(text)) : comp.layers.addText(String(text));
        if (o.name) { L.name = o.name; }
        A.textStyle(L, o);
        if (o.pos) { A.set(A.tf(L, "pos"), o.pos); }
        return L;
    };
    var JUSTIFY = { left: "LEFT_JUSTIFY", center: "CENTER_JUSTIFY", right: "RIGHT_JUSTIFY" };
    // Style a text layer (every key if Source Text is keyed; expression-safe like setText).
    // o: {font (PostScript name), size, fill: hex, stroke: hex, strokeWidth, tracking, leading (px; null = auto),
    //     justify: "left"|"center"|"right", caps: true}
    A.textStyle = function (L, o) {
        var p = A.textProp(L), on = hasExpr(p);
        function apply(td) {
            if (o.font) { td.font = o.font; }
            if (o.size) { td.fontSize = o.size; }
            if (o.fill) { td.applyFill = true; td.fillColor = A.hex(o.fill); }
            if (o.stroke) { td.applyStroke = true; td.strokeColor = A.hex(o.stroke); td.strokeWidth = o.strokeWidth || 1; }
            if (o.tracking !== undefined) { td.tracking = o.tracking; }
            if (o.leading === null) { td.autoLeading = true; } else if (o.leading !== undefined) { td.autoLeading = false; td.leading = o.leading; }
            if (o.justify) {
                if (!JUSTIFY[o.justify]) { throw new Error("textStyle: justify must be left|center|right"); }
                td.justification = ParagraphJustification[JUSTIFY[o.justify]];
            }
            if (o.caps !== undefined) { td.allCaps = !!o.caps; }
            return td;
        }
        if (on) { p.expressionEnabled = false; }
        try {
            if (p.numKeys > 0) {
                for (var k = 1; k <= p.numKeys; k++) { p.setValueAtKey(k, apply(p.keyValue(k))); }
            } else {
                p.setValue(apply(p.value));
            }
        } finally {
            if (on) { p.expressionEnabled = true; }
        }
        if (o.font && A.textDoc(L).font !== o.font) { A.warn("textStyle '" + L.name + "': font '" + o.font + "' is not installed, AE kept '" + A.textDoc(L).font + "'"); }
        return L;
    };

    // Rectangle in a shape layer. target: a comp (a new shape layer, at position [0,0] so o.pos is in comp
    // coordinates, pitfall 12) or an existing shape layer (o.pos in its own coordinates).
    // o: {size: [w, h], pos: [x, y] centre, round, fill: hex (default white; null for none), stroke: hex, strokeWidth,
    //     name: the group's name (default "Rect"), layer: the new layer's name}. Returns the shape layer; get the
    //     group with AE.findProp(L, name). References to earlier groups die when a group is added (pitfall 14).
    A.addRect = function (target, o) {
        o = o || {};
        var L;
        if (target instanceof ShapeLayer) { L = target; } else {
            L = A.comp(target).layers.addShape();
            L.name = o.layer || o.name || "Rect";
            A.set(A.tf(L, "pos"), [0, 0]);
        }
        var root = L.property("ADBE Root Vectors Group");
        root.addProperty("ADBE Vector Group");
        var gi = root.numProperties;
        function contents() { return L.property("ADBE Root Vectors Group").property(gi).property("ADBE Vectors Group"); }
        L.property("ADBE Root Vectors Group").property(gi).name = o.name || "Rect";
        contents().addProperty("ADBE Vector Shape - Rect");
        var r = contents().property(1);
        r.property("ADBE Vector Rect Size").setValue(o.size || [100, 100]);
        r.property("ADBE Vector Rect Position").setValue(o.pos || [0, 0]);
        if (o.round) { r.property("ADBE Vector Rect Roundness").setValue(o.round); }
        if (o.stroke) {
            contents().addProperty("ADBE Vector Graphic - Stroke");
            var st = contents().property(contents().numProperties);
            st.property("ADBE Vector Stroke Color").setValue(A.hex(o.stroke, true));
            st.property("ADBE Vector Stroke Width").setValue(o.strokeWidth || 1);
        }
        if (o.fill !== null) {
            contents().addProperty("ADBE Vector Graphic - Fill");
            contents().property(contents().numProperties).property("ADBE Vector Fill Color").setValue(A.hex(o.fill || "#FFFFFF", true));
        }
        return L;
    };

    // Effect by matchName or display name (any case; see AE.effectName), optionally renamed. Returns it, fetched fresh
    // (adding an effect invalidates earlier references to the layer's effects: get those again with AE.fx).
    A.addEffect = function (L, matchName, name) {
        var fx = L.property("ADBE Effect Parade");
        if (!fx.canAddProperty(matchName)) { matchName = A.effectName(matchName); }   // a display name (or a typo: throws)
        if (!fx.canAddProperty(matchName)) { throw new Error("addEffect: '" + matchName + "' cannot be added to '" + L.name + "'"); }
        fx.addProperty(matchName);
        var i = L.property("ADBE Effect Parade").numProperties;
        if (name) { L.property("ADBE Effect Parade").property(i).name = name; }
        return L.property("ADBE Effect Parade").property(i);
    };
    // An effect by name or index, or one of its parameters (index, name or matchName). Always a fresh reference.
    A.fx = function (L, name, param) {
        var e = L.property("ADBE Effect Parade").property(name);
        if (!e) { throw new Error("fx: no effect '" + name + "' on '" + L.name + "'"); }
        if (param === undefined) { return e; }
        var p = e.property(param);
        if (!p) { throw new Error("fx: effect '" + name + "' on '" + L.name + "' has no parameter '" + param + "'"); }
        return p;
    };
    var CONTROLS = { slider: "ADBE Slider Control", checkbox: "ADBE Checkbox Control", color: "ADBE Color Control",
        point: "ADBE Point Control", angle: "ADBE Angle Control", layer: "ADBE Layer Control" };
    // Expression control: kind slider|checkbox|color|point|angle|layer, named `name`, set to v (hex for color,
    // true/false for checkbox, a layer for layer). Returns its value property: in expressions, effect("name")(1).
    A.control = function (L, kind, name, v) {
        if (!CONTROLS[kind]) { throw new Error("control: kind must be slider|checkbox|color|point|angle|layer"); }
        A.addEffect(L, CONTROLS[kind], name);
        var p = A.fx(L, name, 1);
        if (v !== undefined && v !== null) {
            if (kind === "color") { v = A.hex(v, true); } else if (kind === "checkbox") { v = v ? 1 : 0; } else if (kind === "layer") { v = v.index; }
            p.setValue(v);
        }
        return p;
    };

    // Opacity keys from `a` at frame fromF to `b` at toF (default 0 -> 100). opts as in AE.key (default ease 33/33).
    A.fade = function (L, fromF, toF, a, b, opts) {
        var op = A.tf(L, "opacity");
        opts = opts || { ease: 33 };
        return [A.key(op, fromF, a === undefined ? 0 : a, opts), A.key(op, toF, b === undefined ? 100 : b, opts)];
    };
    // Remove every key of a property. Time Remap is reset to AE's default two keys instead (removing its last key
    // hides it, and later setValue calls fail, pitfall 13). Returns the property, fetched fresh.
    A.clearKeys = function (prop) {
        if (prop.matchName === "ADBE Time Remapping") {
            var L = prop.propertyGroup(prop.propertyDepth);
            L.timeRemapEnabled = false;
            L.timeRemapEnabled = true;
            return L.property("ADBE Time Remapping");
        }
        while (prop.numKeys > 0) { prop.removeKey(prop.numKeys); }
        return prop;
    };

    // ------------------------------------------------------------------ selection / playhead
    // playhead (current time indicator) of a comp in comp frames; with `frame`, moves it there first
    A.cti = function (comp, frame) {
        comp = A.comp(comp);
        if (frame !== undefined && frame !== null) { comp.time = frame * comp.frameDuration; }
        return Math.round(comp.time / comp.frameDuration * 1000) / 1000;
    };
    // what the user has selected: {comp (active comp or null), frame (its playhead), layers, props (properties and
    // groups), keys: [{prop, keys: [key index]}], items (Project panel)}
    A.selected = function () {
        var r = { comp: null, frame: null, layers: [], props: [], keys: [], items: [] }, i;
        try { for (i = 0; i < app.project.selection.length; i++) { r.items.push(app.project.selection[i]); } } catch (e) { }
        var c = app.project.activeItem;
        if (!(c instanceof CompItem)) { return r; }
        r.comp = c;
        r.frame = Math.round(c.time / c.frameDuration * 1000) / 1000;
        var sl = c.selectedLayers, sp = c.selectedProperties;
        for (i = 0; i < sl.length; i++) { r.layers.push(sl[i]); }
        for (i = 0; i < sp.length; i++) {
            r.props.push(sp[i]);
            if (sp[i].propertyType !== PropertyType.PROPERTY) { continue; }
            var sk = [];
            try { sk = sp[i].selectedKeys; } catch (e2) { }
            if (sk.length) { r.keys.push({ prop: sp[i], keys: sk }); }
        }
        return r;
    };
    // text report of AE.selected() (what `ae sel` prints)
    A.sel = function () {
        var s = A.selected(), out = [], i, j;
        if (s.comp) {
            var c = s.comp, fd = c.frameDuration;
            out.push("COMP '" + c.name + "' id=" + c.id + " " + c.width + "x" + c.height + " " + num(c.frameRate) + "fps dur=" + num(c.duration / fd) +
                "f playhead=f" + s.frame + " (" + num(c.time) + "s) work=" + num(c.workAreaStart / fd) + "-" + num((c.workAreaStart + c.workAreaDuration) / fd) + "f");
            for (i = 0; i < s.layers.length; i++) {
                var L = s.layers[i];
                out.push("LAYER #" + L.index + " '" + L.name + "' [" + layerKind(L) + "] " + A.span(L));
            }
            for (i = 0; i < s.props.length; i++) {
                var p = s.props[i], PL = A.layerOf(p);
                var line = "PROP #" + PL.index + " '" + PL.name + "' " + A.propPath(p) + " (" + p.matchName + ")";
                if (p.propertyType === PropertyType.PROPERTY) {
                    try { line += " = " + A.str(p.valueAtTime(c.time, false)); } catch (e1) { }
                    if (p.numKeys) { line += " keys=" + p.numKeys; }
                    var sk = [];
                    try { sk = p.selectedKeys; } catch (e2) { }
                    if (sk.length) {
                        var ks = [];
                        for (j = 0; j < sk.length; j++) { ks.push(sk[j] + "@f" + num(p.keyTime(sk[j]) / fd)); }
                        line += " selected keys: " + ks.join(", ");
                    }
                    if (hasExpr(p)) { line += " (expression)"; }
                } else {
                    line += " (group)";
                }
                out.push(line);
            }
            if (!s.layers.length && !s.props.length) { out.push("(no layers selected)"); }
        } else {
            out.push("COMP none (the active item is not a comp)");
        }
        for (i = 0; i < s.items.length; i++) {
            var it = s.items[i];
            out.push("ITEM '" + it.name + "' [" + it.typeName + "] id=" + it.id + (A.itemPath(it) ? " folder='" + A.itemPath(it) + "'" : ""));
        }
        return out.join("\n");
    };
    // select exactly these layers (one comp; the others get deselected). Returns the array.
    A.select = function (layers) {
        if (!(layers instanceof Array)) { layers = [layers]; }
        if (!layers.length) { return layers; }
        var c = layers[0].containingComp;
        for (var i = 1; i <= c.numLayers; i++) { try { if (c.layer(i).selected) { c.layer(i).selected = false; } } catch (e) { } }
        for (var j = 0; j < layers.length; j++) { layers[j].selected = true; }
        return layers;
    };
    // open a comp in the viewer (and move its playhead to `frame`) to show the user a result
    A.show = function (comp, frame) {
        comp = A.comp(comp);
        comp.openInViewer();
        if (frame !== undefined && frame !== null) { A.cti(comp, frame); }
        return comp;
    };

    // ------------------------------------------------------------------ markers
    function markerTarget(t) {
        if (t instanceof CompItem || isLayer(t)) { return t; }
        return A.comp(t);
    }
    function markerProp(t) {
        return t instanceof CompItem ? t.markerProperty : t.property("ADBE Marker");
    }
    // markers of a comp (or comp name) or a layer: [{index, frame, time, comment, duration (frames), chapter, url, label}]
    A.markers = function (target) {
        var t = markerTarget(target), p = markerProp(t), fd = A.fd(t), out = [];
        for (var k = 1; k <= p.numKeys; k++) {
            var mv = p.keyValue(k), o = { index: k, time: p.keyTime(k), frame: Math.round(p.keyTime(k) / fd * 1000) / 1000 };
            o.comment = mv.comment;
            o.duration = Math.round(mv.duration / fd * 1000) / 1000;
            o.chapter = mv.chapter;
            o.url = mv.url;
            try { o.label = mv.label; } catch (e) { o.label = 0; }
            out.push(o);
        }
        return out;
    };
    // add a marker at comp frame `frame`. o: {duration (frames), label (0-16), chapter, url}. Returns the key index.
    A.marker = function (target, frame, comment, o) {
        o = o || {};
        var t = markerTarget(target), p = markerProp(t), fd = A.fd(t);
        var mv = new MarkerValue(comment === undefined || comment === null ? "" : String(comment));
        if (o.duration) { mv.duration = o.duration * fd; }
        if (o.chapter) { mv.chapter = String(o.chapter); }
        if (o.url) { mv.url = String(o.url); }
        if (o.label !== undefined) { mv.label = o.label; }
        p.setValueAtTime(frame * fd, mv);
        return p.nearestKeyIndex(frame * fd);
    };
    // remove markers whose comment contains `match` (string), matches it (RegExp), or all. Returns how many.
    A.removeMarkers = function (target, match) {
        var t = markerTarget(target), p = markerProp(t), n = 0;
        for (var k = p.numKeys; k >= 1; k--) {
            var c = p.keyValue(k).comment;
            if (match === undefined || match === null || (match instanceof RegExp ? match.test(c) : c.indexOf(String(match)) >= 0)) { p.removeKey(k); n++; }
        }
        return n;
    };
    function markerText(m) {
        return "'" + escText(m.comment) + "'" + (m.duration ? " dur=" + num(m.duration) + "f" : "") + (m.label ? " label=" + m.label : "") +
            (m.chapter ? " chapter='" + escText(m.chapter) + "'" : "") + (m.url ? " url=" + m.url : "");
    }
    // what `ae markers` prints: comp and layer markers of each comp, by frame
    A.markerReport = function (comps) {
        var out = [];
        for (var i = 0; i < comps.length; i++) {
            var c = A.comp(comps[i]), rows = [], ms, j, k;
            ms = A.markers(c);
            for (j = 0; j < ms.length; j++) { rows.push({ f: ms[j].frame, s: "f" + num(ms[j].frame) + " comp " + markerText(ms[j]) }); }
            for (k = 1; k <= c.numLayers; k++) {
                ms = A.markers(c.layer(k));
                for (j = 0; j < ms.length; j++) { rows.push({ f: ms[j].frame, s: "f" + num(ms[j].frame) + " #" + k + " '" + c.layer(k).name + "' " + markerText(ms[j]) }); }
            }
            if (!rows.length) { continue; }
            rows.sort(function (a, b) { return a.f - b.f; });
            out.push("COMP '" + c.name + "' id=" + c.id);
            for (j = 0; j < rows.length; j++) { out.push("  " + rows[j].s); }
        }
        if (!out.length) { out.push("no markers"); }
        return out.join("\n");
    };

    // ------------------------------------------------------------------ expressions
    // Error text of a property's expression, "" when there is none or it evaluates fine. AE 26.5 never throws when a
    // broken expression is set and leaves expressionEnabled true: expressionError is the only sign (pitfall 16).
    A.exprError = function (p) {
        try { if (!p.canSetExpression || p.expression === "") { return ""; } } catch (e0) { return ""; }
        var err = "";
        try { p.valueAtTime(A.layerOf(p).containingComp.time, false); err = p.expressionError || ""; } catch (e) { err = e.message; }
        err = String(err).replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
        // AE: "Expression disabled. Error at line 1 in property 'X' of layer 3 ('Box') in comp 'Main'. Error: <what>"
        var at = /Error at line (\d+)/i.exec(err), what = /(\w*Error: .*)$/.exec(err.replace(/^.*? in comp .*?\. /, ""));
        if (at && what) { err = "line " + at[1] + ": " + what[1]; }
        return err.length > 300 ? err.substr(0, 300) + "..." : err;
    };
    // set an expression and check it: on an error the previous expression is restored and an Error is thrown
    A.expr = function (p, code) {
        var old = p.expression, oldOn = p.expressionEnabled, err = "";
        try { p.expression = String(code); } catch (e) { err = e.message; }
        if (!err) { err = A.exprError(p); }
        if (err) {
            try { p.expression = old; p.expressionEnabled = oldOn; } catch (e2) { }
            throw new Error("expression on '" + A.layerOf(p).name + "' " + A.propPath(p) + ": " + err);
        }
        return p;
    };
    // expression errors in a comp: ["'Main' #3 'Title' Transform/Position: <error>"]. Stops after `deadline` (ms timestamp).
    A.exprErrors = function (comp, deadline) {
        comp = A.comp(comp);
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            if (deadline && new Date().getTime() > deadline) { break; }
            var L = comp.layer(i);
            eachProp(L, function (p) {
                var e = A.exprError(p);
                if (e) { out.push("'" + comp.name + "' #" + L.index + " '" + L.name + "' " + A.propPath(p) + ": " + e); }
            });
        }
        return out;
    };
    // after a mutating `ae run`: WARN for every expression error in the comps the script looked up and the active comp
    A._checkExprs = function () {
        var list = [], seen = {}, k, deadline = new Date().getTime() + 1500;
        for (k in A._touched) { if (A._touched.hasOwnProperty(k)) { list.push(A._touched[k]); seen[k] = true; } }
        try { if (app.project.activeItem instanceof CompItem && !seen[app.project.activeItem.id]) { list.push(app.project.activeItem); } } catch (e0) { }
        app.beginSuppressDialogs();
        try {
            for (var i = 0; i < list.length; i++) {
                var errs = [];
                try { errs = A.exprErrors(list[i], deadline); } catch (e) { continue; }   // e.g. a comp the script removed
                for (var j = 0; j < errs.length; j++) { A._buf.push("WARN expression error " + errs[j]); }
                if (new Date().getTime() > deadline) { A._buf.push("WARN expression check stopped after 1.5 s: ae health checks a whole comp"); break; }
            }
        } finally {
            try { app.endSuppressDialogs(false); } catch (e1) { }
        }
    };

    // ------------------------------------------------------------------ effects
    // matchName of an effect from its matchName or display name (any case); throws with suggestions
    A.effectName = function (name) {
        var list = app.effects, low = String(name).toLowerCase(), near = [], i;
        for (i = 0; i < list.length; i++) { if (list[i].matchName === name) { return name; } }
        for (i = 0; i < list.length; i++) { if (list[i].displayName.toLowerCase() === low) { return list[i].matchName; } }
        for (i = 0; i < list.length && near.length < 8; i++) {
            if (list[i].displayName.toLowerCase().indexOf(low) >= 0 || list[i].matchName.toLowerCase().indexOf(low) >= 0) { near.push(list[i].displayName + " (" + list[i].matchName + ")"); }
        }
        throw new Error("no effect '" + name + "'" + (near.length ? "; did you mean: " + near.join(", ") : "") + " (ae effects <word> searches them)");
    };
    // set several properties of an effect or group: {name|matchName|index: value}. Hex strings for colours,
    // true/false for checkboxes. Throws (listing the valid names) for an unknown key, or when a property is keyed.
    A.setProps = function (g, props) {
        for (var k in props) {
            if (!props.hasOwnProperty(k)) { continue; }
            var p = null;
            try { p = g.property(/^\d+$/.test(k) ? Number(k) : k); } catch (e) { }
            if (!p) { p = A.findProp(g, k); }
            if (!p) {
                var names = [];
                for (var i = 1; i <= g.numProperties; i++) { names.push(g.property(i).name); }
                throw new Error("'" + g.name + "' has no property '" + k + "' (it has: " + names.join(", ") + ")");
            }
            var v = props[k];
            if (typeof v === "boolean") { v = v ? 1 : 0; }
            if (typeof v === "string" && p.propertyValueType === PropertyValueType.COLOR) { v = A.hex(v, true); }
            A.set(p, v);
        }
        return g;
    };

    // ------------------------------------------------------------------ geometry
    // a layer-space point in comp pixels at time t (seconds), through the parent chain; null when a 3D layer is involved
    function toComp(L, x, y, t) {
        for (var guard = 0; L && guard < 64; guard++) {
            if (L.threeDLayer) { return null; }
            var tg = L.property("ADBE Transform Group"), a = tg.property("ADBE Anchor Point").valueAtTime(t, false);
            var s = tg.property("ADBE Scale").valueAtTime(t, false), r = tg.property("ADBE Rotate Z").valueAtTime(t, false) * Math.PI / 180;
            var pp = tg.property("ADBE Position"), px, py;
            if (pp.dimensionsSeparated) {
                px = tg.property("ADBE Position_0").valueAtTime(t, false);
                py = tg.property("ADBE Position_1").valueAtTime(t, false);
            } else {
                var pv = pp.valueAtTime(t, false);
                px = pv[0]; py = pv[1];
            }
            var dx = (x - a[0]) * s[0] / 100, dy = (y - a[1]) * s[1] / 100;
            x = dx * Math.cos(r) - dy * Math.sin(r) + px;
            y = dx * Math.sin(r) + dy * Math.cos(r) + py;
            L = L.parent;
        }
        return [x, y];
    }
    function boundsAt(L, t) {
        if (typeof L.sourceRectAtTime !== "function" || L.nullLayer) { return null; }   // cameras, lights; nulls draw nothing
        var r;
        try { r = L.sourceRectAtTime(t, false); } catch (e) { return null; }
        var xs = [r.left, r.left + r.width], ys = [r.top, r.top + r.height], b = null;
        for (var i = 0; i < 2; i++) {
            for (var j = 0; j < 2; j++) {
                var q = toComp(L, xs[i], ys[j], t);
                if (!q) { return null; }
                if (!b) { b = [q[0], q[1], q[0], q[1]]; }
                b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
            }
        }
        return b;
    }
    // bounding box [left, top, right, bottom] of a layer's content in comp pixels at comp frame f (default: the playhead).
    // 2D only: null for 3D layers (or a 3D parent), cameras, lights and nulls. Text and shape layers use their real extents.
    A.bounds = function (L, f) {
        var c = L.containingComp, b = boundsAt(L, f === undefined || f === null ? c.time : f * c.frameDuration);
        if (!b) { return null; }
        for (var i = 0; i < 4; i++) { b[i] = Math.round(b[i] * 10) / 10; }
        return b;
    };

    // ------------------------------------------------------------------ dump
    function layerKind(L) {
        if (L instanceof TextLayer) { return "text"; }
        if (L instanceof ShapeLayer) { return "shape"; }
        if (L instanceof CameraLayer) { return "camera"; }
        if (L instanceof LightLayer) { return "light"; }
        if (L.nullLayer) { return "null"; }
        if (L.adjustmentLayer) { return "adjustment"; }
        var s = L.source;
        if (s instanceof CompItem) { return "comp"; }
        if (s && s.mainSource instanceof SolidSource) { return "solid"; }
        if (s && s.mainSource instanceof FileSource) { return "footage"; }
        return "layer";
    }
    function sourceText(L) {
        var s = L.source;
        if (!s) { return ""; }
        if (s instanceof CompItem) { return " src=comp:'" + s.name + "'"; }
        if (s.mainSource instanceof SolidSource) { return " src=solid:" + A.toHex(s.mainSource.color) + " " + s.width + "x" + s.height; }
        if (s.file) { return " src='" + s.name + "'" + (s.width ? " " + s.width + "x" + s.height : "") + (s.duration ? " dur=" + num(s.duration) + "s" : "") + " file=" + s.file.fsName; }
        return " src='" + s.name + "'";
    }
    var MATTES = null;
    function matteName(t) {
        if (!MATTES) {
            MATTES = {};
            var n = ["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"];
            for (var i = 0; i < n.length; i++) { try { MATTES[TrackMatteType[n[i]]] = n[i].toLowerCase(); } catch (e) { } }
        }
        return MATTES[t] || String(t);
    }
    function keyText(p, k, fd) {
        var v;
        try { v = A.str(p.keyValue(k)); } catch (e) { v = "?"; }
        var t = num(p.keyTime(k) / fd);
        var ii = p.keyInInterpolationType(k), oo = p.keyOutInterpolationType(k);
        var ab = { linear: "L", bezier: "B", hold: "H" };
        var io = (ab[A.interpName(ii)] || "?") + (ab[A.interpName(oo)] || "?");
        if (isBez(ii) || isBez(oo)) {
            try {
                var ie = p.keyInTemporalEase(k)[0], oe = p.keyOutTemporalEase(k)[0];
                io += "(" + Math.round(ie.influence) + "," + Math.round(oe.influence) + ")";
            } catch (e2) { }
        }
        return t + ":" + v + " " + io;
    }
    function walkAnimated(g, path, fd, lines, ind, maxKeys) {
        for (var i = 1; i <= g.numProperties; i++) {
            var p;
            try { p = g.property(i); } catch (e) { continue; }
            if (!p) { continue; }
            var nm = path ? path + "/" + p.name : p.name;
            if (p.propertyType === PropertyType.PROPERTY) {
                var hasExpr = false;
                try { hasExpr = p.canSetExpression && p.expression !== ""; } catch (e1) { }
                var nk = 0;
                try { nk = p.numKeys; } catch (e2) { }
                if (nk > 0 || hasExpr) {
                    var s = ind + nm + " (" + p.matchName + ")";
                    if (nk > 0) {
                        var ks = [];
                        for (var k = 1; k <= nk && k <= maxKeys; k++) { ks.push(keyText(p, k, fd)); }
                        s += " keys[" + nk + "]: " + ks.join(" | ") + (nk > maxKeys ? " | ..." : "");
                    }
                    lines.push(s);
                    if (hasExpr) {
                        var ex = String(p.expression).replace(/\r\n|\r|\n/g, " ⏎ ");
                        if (ex.length > 400) { ex = ex.substr(0, 400) + "..."; }
                        lines.push(ind + "  expr" + (p.expressionEnabled ? "" : " (OFF)") + ": " + ex);
                        var err = "";
                        try { err = p.expressionError; } catch (e3) { }
                        if (err) { lines.push(ind + "  expr ERROR: " + String(err).replace(/\r\n|\r|\n/g, " ")); }
                    }
                }
            } else {
                walkAnimated(p, nm, fd, lines, ind, maxKeys);
            }
        }
    }
    var STATIC_SKIP = { "ADBE Transform Group": 1, "ADBE Effect Parade": 1, "ADBE Marker": 1, "ADBE Material Options Group": 1,
        "ADBE Plane Options Group": 1, "ADBE Extrsn Options Group": 1, "ADBE Text Document": 1 };
    function plainValue(p) {
        try {
            var t = p.propertyValueType;
            return t !== PropertyValueType.NO_VALUE && t !== PropertyValueType.CUSTOM_VALUE && t !== PropertyValueType.MARKER && t !== PropertyValueType.TEXT_DOCUMENT;
        } catch (e) { return false; }
    }
    function isMod(p) {
        try { return p.isModified && !(p.numKeys > 0) && !(p.canSetExpression && p.expression !== ""); } catch (e) { return false; }
    }
    function valText(p, t) {
        try {
            var v = t === undefined ? p.value : p.valueAtTime(t, false);
            if (p.propertyValueType === PropertyValueType.COLOR) { return A.toHex(v); }
            return A.str(v);
        } catch (e) { return "?"; }
    }
    // changed, un-keyed, expression-free values of an effect: "Name=value, ..." (keyed ones are listed with the keys)
    function fxParams(e, t) {
        var out = [];
        for (var i = 1; i <= e.numProperties; i++) {
            var p;
            try { p = e.property(i); } catch (e1) { continue; }
            if (!p || p.propertyType !== PropertyType.PROPERTY || !isMod(p)) { continue; }
            if (!plainValue(p)) { continue; }
            out.push(p.name + "=" + valText(p, t));
        }
        return out.join(", ");
    }
    // every changed static value below g (shape contents, masks, text animators, layer styles): one line each
    function walkStatic(g, path, lines, ind, t) {
        for (var i = 1; i <= g.numProperties; i++) {
            var p;
            try { p = g.property(i); } catch (e) { continue; }
            if (!p || STATIC_SKIP[p.matchName]) { continue; }
            var nm = path ? path + "/" + p.name : p.name;
            if (p.propertyType === PropertyType.PROPERTY) {
                if (!isMod(p)) { continue; }
                if (!plainValue(p)) { continue; }
                lines.push(ind + nm + " (" + p.matchName + ") = " + valText(p, t));
            } else {
                walkStatic(p, nm, lines, ind, t);
            }
        }
    }
    // Text line for dump. Without an expression the stored text is exact. With an expression, the
    // post-expression text at the layer's last frame is shown (typewriters are complete there),
    // unless raw=true (toggles the expression off to read the source: a net-zero mutation).
    var JUST_NAMES = null;
    function textInfo(L, raw, at) {
        var p = A.textProp(L), fd = A.fd(L), td, s;
        if (hasExpr(p) && !raw) {
            var t = at !== undefined ? at : Math.max(L.inPoint, L.outPoint - fd);
            td = p.valueAtTime(t, false);
            s = "(expr, post@f" + num(t / fd) + ") '" + escText(td.text) + "'";
        } else {
            td = hasExpr(p) ? A.textDoc(L, at || 0) : p.valueAtTime(at || 0, false);
            s = (hasExpr(p) ? "(raw) " : "") + "'" + escText(td.text) + "'";
        }
        try { s += " font=" + td.font + " size=" + num(td.fontSize) + " track=" + num(td.tracking); } catch (e) { }
        try { if (td.applyFill) { s += " fill=" + A.toHex(td.fillColor); } } catch (e2) { }
        try { if (td.applyStroke) { s += " stroke=" + A.toHex(td.strokeColor) + "/" + num(td.strokeWidth); } } catch (e3) { }
        try { s += " leading=" + (td.autoLeading ? "auto" : num(td.leading)); } catch (e4) { }
        try {
            if (!JUST_NAMES) {
                JUST_NAMES = {};
                var jn = ["LEFT_JUSTIFY", "CENTER_JUSTIFY", "RIGHT_JUSTIFY", "FULL_JUSTIFY_LASTLINE_LEFT", "FULL_JUSTIFY_LASTLINE_CENTER", "FULL_JUSTIFY_LASTLINE_RIGHT", "FULL_JUSTIFY_LASTLINE_FULL"];
                for (var j = 0; j < jn.length; j++) { try { JUST_NAMES[ParagraphJustification[jn[j]]] = jn[j].replace(/_JUSTIFY/, "").toLowerCase(); } catch (e5) { } }
            }
            s += " just=" + (JUST_NAMES[td.justification] || td.justification);
        } catch (e6) { }
        try { if (td.boxText) { s += " box=" + num(td.boxTextSize[0]) + "x" + num(td.boxTextSize[1]) + "@" + num(td.boxTextPos[0]) + "," + num(td.boxTextPos[1]); } } catch (e7) { }
        try {
            var r = L.sourceRectAtTime(at !== undefined ? at : Math.max(L.inPoint, L.outPoint - fd), false);
            s += " ink=[" + num(r.left) + "," + num(r.top) + " " + num(r.width) + "x" + num(r.height) + "]";
        } catch (e8) { }
        return s;
    }
    function compHeader(comp) {
        var fd = comp.frameDuration;
        return "COMP '" + comp.name + "' id=" + comp.id + " " + comp.width + "x" + comp.height + " " + num(comp.frameRate) + "fps dur=" +
            num(comp.duration / fd) + "f (" + num(comp.duration) + "s) layers=" + comp.numLayers + " folder='" + A.itemPath(comp) + "'" +
            (comp.workAreaStart ? " work=" + num(comp.workAreaStart / fd) + "+" + num(comp.workAreaDuration / fd) + "f" : "");
    }
    // dump lines of one layer (A.dump without the precomp recursion); `at` in seconds or undefined
    function dumpLayer(L, o, ind, at) {
        var lines = [], fd = L.containingComp.frameDuration, maxKeys = o.maxKeys || 30;
        var s = ind + "#" + L.index + " '" + L.name + "' [" + layerKind(L) + "]" + sourceText(L) + " " + A.span(L);
        try { if (L.stretch !== 100) { s += " stretch=" + num(L.stretch); } } catch (e0) { }
        if (L.parent) { s += " parent=#" + L.parent.index + "'" + L.parent.name + "'"; }
        try { if (L.trackMatteType !== TrackMatteType.NO_TRACK_MATTE) { s += " matte=" + matteName(L.trackMatteType) + (L.trackMatteLayer ? "<#" + L.trackMatteLayer.index + "'" + L.trackMatteLayer.name + "'" : ""); } } catch (e1) { }
        try { if (L.isTrackMatte) { s += " IS-MATTE"; } } catch (e2) { }
        s += L.enabled ? "" : " DISABLED";
        try { if (L.solo) { s += " SOLO"; } if (L.shy) { s += " shy"; } if (L.locked) { s += " locked"; } } catch (e3) { }
        try { if (L.threeDLayer) { s += " 3D"; } if (L.hasAudio) { s += L.audioEnabled ? " audio" : " audio-off"; } if (L.timeRemapEnabled) { s += " timeremap"; } if (L.motionBlur) { s += " mb"; } } catch (e4) { }
        try { if (L.blendingMode !== BlendingMode.NORMAL) { s += " blend=" + L.blendingMode; } } catch (e5) { }
        lines.push(s);
        // transform
        var tg = L.property("ADBE Transform Group"), tv = [];
        if (tg) {
            for (var j = 1; j <= tg.numProperties; j++) {
                var tp = tg.property(j);
                try {
                    if (!tp || tp.propertyType !== PropertyType.PROPERTY) { continue; }
                    if (tp.matchName.indexOf("ADBE Position_") === 0 && !tg.property("ADBE Position").dimensionsSeparated) { continue; }
                    if (tp.matchName === "ADBE Position" && tp.dimensionsSeparated) { continue; }
                    if (!L.threeDLayer && (tp.matchName === "ADBE Orientation" || tp.matchName === "ADBE Rotate X" || tp.matchName === "ADBE Rotate Y")) { continue; }
                    if (tp.matchName === "ADBE Envir Appear in Reflect") { continue; }
                    var ee = "";
                    if (tp.expressionEnabled && tp.expression !== "") { ee = "~"; try { if (tp.expressionError) { ee = "~!"; } } catch (e8) { } }
                    tv.push(tp.name.replace(/ /g, "") + "=" + A.str(at === undefined ? tp.value : tp.valueAtTime(at, false)) + (tp.numKeys ? "*" : "") + ee);
                } catch (e6) { }
            }
            lines.push(ind + "    tf " + tv.join(" "));
        }
        if (L instanceof TextLayer) {
            try { lines.push(ind + "    text " + textInfo(L, o.rawText, at)); } catch (e7) { lines.push(ind + "    text ?" + e7.message); }
        }
        // effects list
        var fx = L.property("ADBE Effect Parade");
        if (fx && fx.numProperties > 0) {
            var names = [];
            for (var fi = 1; fi <= fx.numProperties; fi++) {
                var ef = fx.property(fi), pv = fxParams(ef, at);
                names.push("'" + ef.name + "'" + (ef.name !== ef.matchName ? " (" + ef.matchName + ")" : "") + (ef.enabled ? "" : " OFF") + (pv ? " {" + pv + "}" : ""));
            }
            lines.push(ind + "    fx " + names.join("; "));
        }
        if (o.props) {
            walkStatic(L, "", lines, ind + "    prop ", at);
        }
        if (o.keys !== false) {
            walkAnimated(L, "", fd, lines, ind + "    ", maxKeys);
        }
        return lines;
    }
    // Readable tree of a comp. o: {depth:0 (precomp recursion), keys:true, maxKeys:30, filter:name|RegExp,
    //   rawText:false (true = read expression-driven Source Text raw; mutates, so run inside AE.run),
    //   at: comp frame for the values (default: the comp's current time), props: also every changed static value
    //   (shape contents, masks, text animators, layer styles)}.
    // Transform values are post-expression; "*" = keyed, "~" = expression, "~!" = expression with an error.
    // Effects list their changed parameter values; ink = sourceRectAtTime (layer space).
    A.dump = function (comp, o, _ind, _seen) {
        comp = A.comp(comp);
        o = o || {};
        var ind = _ind || "", lines = [], fd = comp.frameDuration;
        var at = o.atTime !== undefined ? o.atTime : (o.at !== undefined && o.at !== null ? o.at * fd : undefined);
        _seen = _seen || {};
        lines.push(ind + compHeader(comp));
        var cm = A.markers(comp);
        if (cm.length) {
            var ms = [];
            for (var m = 0; m < cm.length; m++) { ms.push("f" + num(cm[m].frame) + " " + markerText(cm[m])); }
            lines.push(ind + "    markers " + ms.join(" | "));
        }
        for (var i = 1; i <= comp.numLayers; i++) {
            var L = comp.layer(i);
            if (o.filter && !((typeof o.filter === "string" && L.name === o.filter) || (o.filter instanceof RegExp && o.filter.test(L.name)))) { continue; }
            lines = lines.concat(dumpLayer(L, o, ind, at));
            if (o.depth > 0 && L.source instanceof CompItem && !_seen[L.source.id]) {
                _seen[L.source.id] = true;
                var sub = {};
                for (var kk in o) { sub[kk] = o[kk]; }
                sub.depth = o.depth - 1; sub.filter = null; sub.at = null;
                sub.atTime = at === undefined ? undefined : (at - L.startTime) / ((L.stretch || 100) / 100);
                lines.push(A.dump(L.source, sub, ind + "        ", _seen));
                _seen[L.source.id] = false;
            }
        }
        return lines.join("\n");
    };

    // Short project overview: comps with folder/size/fps/duration, then the layers of mainName (default: the active comp).
    A.tree = function (mainName) {
        mainName = mainName || A.MAIN;
        var comps = A.comps(), rows = [];
        for (var i = 0; i < comps.length; i++) {
            var c = comps[i];
            rows.push({ k: (A.itemPath(c) + "/" + c.name).toLowerCase(), s: "  " + (A.itemPath(c) ? A.itemPath(c) + "/" : "") + c.name + "  " + c.width + "x" + c.height + " " + num(c.frameRate) + "fps " + num(c.duration / c.frameDuration) + "f (" + num(c.duration) + "s) layers=" + c.numLayers + " id=" + c.id });
        }
        rows.sort(function (a, b) { return a.k < b.k ? -1 : (a.k > b.k ? 1 : 0); });
        var out = ["PROJECT " + (app.project.file ? app.project.file.fsName : "(unsaved)") + " items=" + app.project.numItems + " comps=" + comps.length + " footage=" + A.items(FootageItem).length + (app.project.dirty ? " (unsaved changes)" : "")];
        out.push("COMPS (folder/name size fps duration):");
        for (var j = 0; j < rows.length; j++) { out.push(rows[j].s); }
        var main = mainName ? A.comps(mainName) : [];
        if (!mainName && app.project.activeItem instanceof CompItem) { main = [app.project.activeItem]; }
        if (main.length) {
            var m = main[0];
            out.push("MAIN '" + m.name + "' layers (in/out/start in frames):");
            for (var l = 1; l <= m.numLayers; l++) {
                var L = m.layer(l);
                out.push("  #" + l + " '" + L.name + "' " + A.span(L) + " [" + layerKind(L) + "]" + sourceText(L).replace(/ file=.*$/, "") + (L.enabled ? "" : " DISABLED"));
            }
        } else if (mainName) {
            out.push("(main comp '" + mainName + "' not found)");
        }
        return out.join("\n");
    };

    // ------------------------------------------------------------------ health / find
    function usedNames(it) {
        var u = [];
        try { for (var i = 0; i < it.usedIn.length; i++) { u.push("'" + it.usedIn[i].name + "'"); } } catch (e) { }
        return u.length ? u.join(", ") : "no comp";
    }
    function clip(s, n) {
        s = escText(s);
        return s.length > (n || 120) ? s.substr(0, n || 120) + "..." : s;
    }
    // Problems a project and some comps have: missing footage and fonts, expression errors, layers that are never
    // visible or sit off screen, text that crosses the frame edge (or the safe margin, o.safe = % of each side).
    // Lines start with "WARN" (a problem) or "info"; the last line counts the problems. o: {safe: 0, samples: 5}
    A.health = function (comps, o) {
        o = o || {};
        var out = [], n = 0, i, j, k;
        function warn(s) { out.push("WARN " + s); n++; }
        var foot = A.items(FootageItem), unused = [];
        for (i = 0; i < foot.length; i++) {
            var it = foot[i], isFile = false;
            try { isFile = it.mainSource instanceof FileSource; } catch (e0) { }
            if (!isFile) { continue; }
            if (it.footageMissing) {
                var fp = "";
                try { fp = it.file ? " " + it.file.fsName : ""; } catch (e1) { }
                warn("missing footage '" + it.name + "' id=" + it.id + fp + " (used in " + usedNames(it) + ")");
            } else if (it.usedIn.length === 0) {
                unused.push("'" + it.name + "'");
            }
        }
        try {
            var mf = app.fonts.missingOrSubstitutedFonts, fn = [];
            for (i = 0; i < mf.length; i++) { fn.push(mf[i].postScriptName); }
            if (fn.length) { warn("missing or substituted fonts: " + fn.join(", ")); }
        } catch (e2) { }
        if (unused.length) { out.push("info unused footage (" + unused.length + "): " + unused.slice(0, 15).join(", ") + (unused.length > 15 ? ", ..." : "")); }
        var byName = {}, all = A.comps();
        for (i = 0; i < all.length; i++) { k = "n" + all[i].name; if (!byName[k]) { byName[k] = []; } byName[k].push(all[i].id); }
        for (k in byName) {
            if (byName.hasOwnProperty(k) && byName[k].length > 1) { out.push("info " + byName[k].length + " comps named '" + k.substr(1) + "' (ids " + byName[k].join(",") + "): use AE.comp(id)"); }
        }
        var m = (o.safe || 0) / 100, samples = o.samples || 5;
        for (i = 0; i < comps.length; i++) {
            var c = A.comp(comps[i]), fd = c.frameDuration, W = c.width, H = c.height;
            out.push("COMP '" + c.name + "' id=" + c.id);
            var errs = A.exprErrors(c);
            for (j = 0; j < errs.length; j++) { warn("expression error " + errs[j]); }
            for (j = 1; j <= c.numLayers; j++) {
                var L = c.layer(j), tag = "'" + c.name + "' #" + j + " '" + L.name + "'";
                if (L.outPoint <= 0 || L.inPoint >= c.duration) {
                    if (L.enabled) { warn("never visible " + tag + " " + A.span(L) + " (the comp runs 0.." + num(c.duration / fd) + "f)"); }
                    continue;
                }
                var skip = !L.enabled || typeof L.sourceRectAtTime !== "function" || L.nullLayer || L.adjustmentLayer;
                try { skip = skip || L.guideLayer || L.isTrackMatte || !L.hasVideo; } catch (e3) { }
                if (skip) { continue; }
                var a = Math.max(L.inPoint, 0), b = Math.min(L.outPoint, c.duration) - fd, got = 0, off = 0, edge = [];
                for (var s = 0; s < samples; s++) {
                    var t = samples === 1 || b <= a ? a : a + (b - a) * s / (samples - 1);
                    var bb = boundsAt(L, t);
                    if (!bb) { break; }
                    if (bb[2] - bb[0] <= 0 && bb[3] - bb[1] <= 0) { break; }   // no content (an empty shape layer)
                    if (A.tf(L, "opacity").valueAtTime(t, false) === 0) { continue; }
                    got++;
                    if (bb[2] <= 0 || bb[0] >= W || bb[3] <= 0 || bb[1] >= H) { off++; }
                    else if (L instanceof TextLayer && (bb[0] < W * m - 0.5 || bb[1] < H * m - 0.5 || bb[2] > W * (1 - m) + 0.5 || bb[3] > H * (1 - m) + 0.5)) {
                        edge.push("f" + Math.round(t / fd));
                    }
                }
                if (got && off === got) { warn("off screen " + tag + ": outside the frame at every sampled frame (" + got + ")"); }
                if (edge.length) { warn("text " + tag + " crosses the " + (m ? o.safe + "% safe margin" : "frame edge") + " at " + edge.join(",")); }
            }
        }
        out.push(n ? n + " problem(s)" : "no problems found");
        return out.join("\n");
    };
    // Search the project. o: {regex: false, scopes: "name,text,expr,file,effect,marker", comp: name (only this comp)}.
    // Text of expression-driven Source Text is read post-expression at the layer's last frame. Returns report lines.
    A.find = function (query, o) {
        o = o || {};
        var re = o.regex ? new RegExp(query, "i") : null, q = String(query).toLowerCase(), out = [], i, j, k, ms;
        var scopes = "," + (o.scopes || "name,text,expr,file,effect,marker") + ",";
        function on(x) { return scopes.indexOf("," + x + ",") >= 0; }
        function hit(v) { v = String(v); return re ? re.test(v) : v.toLowerCase().indexOf(q) >= 0; }
        if (!o.comp) {
            var items = A.items();
            for (i = 0; i < items.length; i++) {
                var it = items[i], where = A.itemPath(it) ? " folder='" + A.itemPath(it) + "'" : "";
                if (on("name") && hit(it.name)) { out.push("name   " + it.typeName + " '" + it.name + "' id=" + it.id + where); }
                try {
                    if (on("file") && it instanceof FootageItem && it.file && hit(it.file.fsName)) { out.push("file   '" + it.name + "' id=" + it.id + " " + it.file.fsName + " (used in " + usedNames(it) + ")"); }
                } catch (e0) { }
            }
        }
        var comps = o.comp ? [A.comp(o.comp)] : A.comps();
        for (i = 0; i < comps.length; i++) {
            var c = comps[i], fd = c.frameDuration;
            if (on("marker")) {
                ms = A.markers(c);
                for (k = 0; k < ms.length; k++) { if (hit(ms[k].comment)) { out.push("marker '" + c.name + "' f" + num(ms[k].frame) + " comp: '" + clip(ms[k].comment) + "'"); } }
            }
            for (j = 1; j <= c.numLayers; j++) {
                var L = c.layer(j), tag = "'" + c.name + "' #" + j + " '" + L.name + "'";
                if (on("name") && hit(L.name)) { out.push("layer  " + tag); }
                if (on("text") && L instanceof TextLayer) {
                    var p = A.textProp(L), texts = [];
                    if (p.numKeys > 0) { for (k = 1; k <= p.numKeys; k++) { texts.push(p.keyValue(k).text); } }
                    else { texts.push(p.valueAtTime(hasExpr(p) ? Math.max(L.inPoint, L.outPoint - fd) : 0, false).text); }
                    for (k = 0; k < texts.length; k++) { if (hit(texts[k])) { out.push("text   " + tag + ": '" + clip(texts[k]) + "'"); break; } }
                }
                if (on("effect")) {
                    var fx = L.property("ADBE Effect Parade");
                    for (k = 1; fx && k <= fx.numProperties; k++) {
                        if (hit(fx.property(k).name) || hit(fx.property(k).matchName)) { out.push("effect " + tag + ": " + fx.property(k).name + " (" + fx.property(k).matchName + ")"); }
                    }
                }
                if (on("marker")) {
                    ms = A.markers(L);
                    for (k = 0; k < ms.length; k++) { if (hit(ms[k].comment)) { out.push("marker " + tag + " f" + num(ms[k].frame) + ": '" + clip(ms[k].comment) + "'"); } }
                }
                if (on("expr")) {
                    eachProp(L, function (pr) {
                        var ex = "";
                        try { ex = pr.canSetExpression ? pr.expression : ""; } catch (e1) { }
                        if (ex !== "" && hit(ex)) { out.push("expr   " + tag + " " + A.propPath(pr) + ": " + clip(String(ex).replace(/\r\n|\r|\n/g, " ⏎ "))); }
                    });
                }
            }
        }
        out.push(out.length ? out.length + " match(es)" : "no matches");
        return out.join("\n");
    };

    // ------------------------------------------------------------------ diff snapshot / graph data
    // Whole-project state for `ae run --diff`: items, then per comp "@C id header" and per layer "@L key" + its dump
    // lines (keys, expressions and changed static values).
    A._snapshot = function () {
        var out = ["@I"], items = A.items(), comps, i, j;
        for (i = 0; i < items.length; i++) {
            var it = items[i];
            out.push(it.typeName + " '" + it.name + "' id=" + it.id + (A.itemPath(it) ? " folder='" + A.itemPath(it) + "'" : ""));
        }
        comps = A.comps();
        for (i = 0; i < comps.length; i++) {
            var c = comps[i];
            out.push("@C " + c.id + " " + compHeader(c));
            var cm = A.markers(c);
            for (j = 0; j < cm.length; j++) { out.push("marker f" + num(cm[j].frame) + " " + markerText(cm[j])); }
            for (j = 1; j <= c.numLayers; j++) {
                var L = c.layer(j), key;
                try { key = "id" + L.id; } catch (e) { key = "name " + L.name; }
                if (key === "idundefined") { key = "name " + L.name; }
                out.push("@L " + key);
                out = out.concat(dumpLayer(L, { maxKeys: 100000, props: true }, ""));
            }
        }
        return out.join("\n");
    };
    A._snapshotTo = function (path) {
        app.beginSuppressDialogs();
        try { A.writeText(path, A._snapshot()); } catch (e) { A.warn("diff snapshot failed: " + e.message); }
        try { app.endSuppressDialogs(false); } catch (e1) { }
    };
    // Samples of a numeric property for `ae graph`: header, keys, then "S frame value" every `step` frames
    // (post-expression). Range: fromF..toF, default the keys +-5 frames (or the layer) inside the comp.
    A.graphData = function (p, fromF, toF, step) {
        var T = PropertyValueType, vt = p.propertyValueType;
        var spatial = vt === T.TwoD_SPATIAL || vt === T.ThreeD_SPATIAL;
        if (!(spatial || vt === T.OneD || vt === T.TwoD || vt === T.ThreeD || vt === T.COLOR)) { throw new Error(A.propPath(p) + " is not a numeric property"); }
        var L = A.layerOf(p), c = L.containingComp, fd = c.frameDuration, maxF = Math.round(c.duration / fd);
        var a = p.numKeys > 0 ? p.keyTime(1) / fd - 5 : L.inPoint / fd, b = p.numKeys > 0 ? p.keyTime(p.numKeys) / fd + 5 : L.outPoint / fd;
        if (fromF === undefined || fromF === null) { fromF = Math.max(0, Math.floor(a)); }
        if (toF === undefined || toF === null) { toF = Math.min(maxF, Math.ceil(b)); }
        step = step || 0.5;
        if (toF <= fromF) { throw new Error("graph: empty range f" + fromF + "..f" + toF); }
        if ((toF - fromF) / step > 4000) { step = (toF - fromF) / 4000; }
        var out = ["PROP '" + L.name + "' " + A.propPath(p) + " (" + p.matchName + ") fps=" + num(c.frameRate) + " spatial=" + (spatial ? 1 : 0) + " color=" + (vt === T.COLOR ? 1 : 0)];
        out.push("RANGE " + num(fromF) + " " + num(toF) + " " + num(step));
        for (var k = 1; k <= p.numKeys; k++) { out.push("KEY " + keyText(p, k, fd)); }
        for (var i = 0; fromF + i * step <= toF + 1e-9; i++) {
            var f = fromF + i * step, v = p.valueAtTime(f * fd, false), vs = [];
            if (v instanceof Array) { for (var d = 0; d < v.length; d++) { vs.push(num(v[d])); } } else { vs.push(num(v)); }
            out.push("S " + num(f) + " " + vs.join(","));
        }
        return out.join("\n");
    };

    // ------------------------------------------------------------------ frame ranges
    // Comp frames [from, to] (both inclusive) of o.from/o.to (a missing end: the comp's start or end), the whole comp
    // with o.full, else the work area. Throws when the range is empty or reaches outside the comp.
    A.frameRange = function (comp, o) {
        comp = A.comp(comp);
        o = o || {};
        var fd = comp.frameDuration, n = Math.round(comp.duration / fd), a, b;
        var num = function (v, name) {
            var x = typeof v === "number" || (typeof v === "string" && /^\s*-?\d+\s*$/.test(v)) ? Number(v) : NaN;
            if (isNaN(x) || Math.round(x) !== x) { throw new Error("frameRange: " + name + " must be a whole frame number, got '" + v + "'"); }
            return x;
        };
        if (o.from !== undefined || o.to !== undefined) {
            a = o.from !== undefined ? num(o.from, "from") : 0;
            b = o.to !== undefined ? num(o.to, "to") : n - 1;
        } else if (o.full) {
            a = 0; b = n - 1;
        } else {
            a = Math.round(comp.workAreaStart / fd);
            b = Math.round((comp.workAreaStart + comp.workAreaDuration) / fd) - 1;
        }
        if (b < a) { throw new Error("frameRange: empty range " + a + ".." + b); }
        if (a < 0 || b >= n) { throw new Error("frameRange: frames " + a + ".." + b + " outside '" + comp.name + "' (0.." + (n - 1) + ")"); }
        return [a, b];
    };

    // ------------------------------------------------------------------ snapshots
    // Queue PNG renders of comp frames. ASYNC in AE 2026: files appear seconds after the script ends.
    // Logs "PNG <path>" per frame; `ae run` waits for those files. res: 1|2|3|4|"full"|"half"|[x,y]|null(keep).
    // File name: <outDir>/<prefix>_f<frame 4 digits>.png.  Returns the paths.
    A.snap = function (comp, frames, outDir, prefix, res) {
        comp = A.comp(comp);
        var dir = new Folder(outDir || (A.tmp + "/snap"));
        if (!dir.exists) { dir.create(); }
        prefix = prefix || comp.name.replace(/[^A-Za-z0-9_-]+/g, "_");
        var fd = comp.frameDuration, maxF = Math.round(comp.duration / fd);
        var orig = comp.resolutionFactor, paths = [];
        var rf = null;
        if (res === "full" || res === 1) { rf = [1, 1]; }
        else if (res === "half" || res === 2) { rf = [2, 2]; }
        else if (res === "third" || res === 3) { rf = [3, 3]; }
        else if (res === "quarter" || res === 4) { rf = [4, 4]; }
        else if (res instanceof Array) { rf = res; }
        try {
            if (rf) { comp.resolutionFactor = rf; }   // taken at call time, so restoring right after is fine
            for (var i = 0; i < frames.length; i++) {
                var fr = frames[i];
                if (fr < 0 || fr >= maxF) { throw new Error("snap: frame " + fr + " outside '" + comp.name + "' (0.." + (maxF - 1) + ")"); }
                var f = new File(dir.fsName + "/" + prefix + "_f" + pad(Math.round(fr), 4) + ".png");
                if (f.exists) { f.remove(); }
                comp.saveFrameToPng(fr * fd, f);
                paths.push(f.fsName);
                A._buf.push("PNG " + f.fsName);
            }
        } finally {
            if (rf) { comp.resolutionFactor = orig; }
        }
        return paths;
    };

    // ------------------------------------------------------------------ render
    // Output module templates to look for, best first, per kind of file.
    var RENDER_TEMPLATES = {
        master: [/ProRes 422 HQ/i, /^Lossless$/i, /Lossless/i],
        alpha: [/ProRes 4444.*Alpha/i, /Lossless with Alpha/i, /Alpha/i],
        h264: [/^H\.264/i, /H\.264/i]
    };
    // Render `comp` to `path` through the render queue without disturbing the user's queue: items already queued are
    // switched off for the duration and switched back on afterwards, and the added item is removed again.
    //   o.kind: "master" (ProRes 422 HQ or Lossless, default) | "alpha" (with alpha channel) | "h264"
    //   o.full: whole comp; o.from/o.to: comp frames, both inclusive; default: the work area
    //   o.ame: hand the item to Media Encoder (queueInAME) instead of rendering in AE; needs a saved project
    // render() blocks AE until the file is written. Logs "RENDERED <path>" (or "AME <path>"). Returns the path.
    A.render = function (comp, path, o) {
        comp = A.comp(comp);
        o = o || {};
        var kind = o.kind || "master", wanted = RENDER_TEMPLATES[kind];
        if (!wanted) { throw new Error("render: unknown kind '" + kind + "' (master, alpha, h264)"); }
        if (o.ame && !app.project.file) { throw new Error("render: Media Encoder reads the project from disk; save it first"); }
        if (o.ame && !app.project.renderQueue.canQueueInAME) { throw new Error("render: Media Encoder is not available"); }
        var fd = comp.frameDuration, start, dur;
        if (o.from !== undefined || o.to !== undefined) {
            var fromF = o.from !== undefined ? o.from : 0, toF = o.to !== undefined ? o.to : Math.round(comp.duration / fd) - 1;
            if (toF < fromF) { throw new Error("render: to (" + toF + ") is before from (" + fromF + ")"); }
            start = fromF * fd; dur = Math.min((toF - fromF + 1) * fd, comp.duration - start);
        } else if (o.full) {
            start = 0; dur = comp.duration;
        } else {
            start = comp.workAreaStart; dur = comp.workAreaDuration;
        }
        if (dur <= 0) { throw new Error("render: empty time span"); }

        var rq = app.project.renderQueue, paused = [], item = null, i, out;
        for (i = 1; i <= rq.numItems; i++) {
            if (rq.item(i).status === RQItemStatus.QUEUED) { paused.push(rq.item(i)); rq.item(i).render = false; }
        }
        try {
            item = rq.items.add(comp);
            for (i = 0; i < item.templates.length; i++) {
                if (item.templates[i] === "Best Settings") { item.applyTemplate("Best Settings"); break; }
            }
            // after the template: it resets the time span to the comp's length
            item.timeSpanStart = start;
            item.timeSpanDuration = dur;
            var om = item.outputModule(1), names = om.templates, pick = null;
            for (var w = 0; w < wanted.length && pick === null; w++) {
                for (i = 0; i < names.length; i++) { if (wanted[w].test(names[i])) { pick = names[i]; break; } }
            }
            if (pick === null) { throw new Error("render: no output module template for '" + kind + "'; available: " + names.join(", ")); }
            om.applyTemplate(pick);
            A._buf.push("TEMPLATE " + pick);
            var f = new File(path);
            if (f.parent && !f.parent.exists) { f.parent.create(); }
            if (f.exists) { f.remove(); }
            om.file = f;
            out = om.file.fsName;   // AE may adjust the extension to the format
            if (o.ame) {
                rq.queueInAME(true);
                A._buf.push("AME " + out);
            } else {
                rq.render();
                A._buf.push("RENDERED " + out);
            }
        } finally {
            if (item) { try { item.remove(); } catch (e) { } }
            for (i = 0; i < paused.length; i++) { try { paused[i].render = true; } catch (e2) { } }
        }
        return out;
    };

    return A;
})();
