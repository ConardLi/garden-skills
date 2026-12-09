// Figure Studio viewer runtime. Inlined into every viewer page by
// scripts/exporters/html-reader.mjs; independent of the page's interface.
//
// The page opens on a pre-rendered figure and never lays out on its own thread.
// Any other style × medium is solved in a background Web Worker that is started
// the first time it is needed:
//
//   - The engine sits in the page as one inert <script type="text/plain"
//     id="fs-engine">: its modules in dependency order plus its data, as JSON,
//     raw-deflated and base64'd (scripts/exporters/engine-bundle.mjs).
//   - A small classic worker receives that text, inflates it, turns each module
//     into a blob URL with its `fs:<key>` imports pointed at the blobs before
//     it, and import()s the entry.
//     (Chrome refuses a module worker whose script is a page-made blob URL under
//     file://, so the blobs are made inside the worker.)
//   - Results are cached by style@medium. A newer request on the main lane
//     terminates the worker that is still solving an older one.
//   - A second, background lane fills the cache ahead of time (style thumbnails)
//     without ever delaying what the user asked for.
//
// window.FigureRuntime.create({ data, disabled }) -> runtime (see the end of this file).
(function (global) {
  'use strict';

  var BOOT = [
    'self.onmessage = async function (e) {',
    '  var m = e.data;',
    '  if (!m || m.op !== "init") return;',
    '  try {',
    '    var bin = atob(m.packed), bytes = new Uint8Array(bin.length);',
    '    for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);',
    '    var text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();',
    '    var bundle = JSON.parse(text), urls = {};',
    '    for (var i = 0; i < bundle.modules.length; i++) {',
    '      var key = bundle.modules[i][0];',
    '      var code = bundle.modules[i][1].replace(/from\\s+\'fs:([^\']+)\'/g, function (_x, dep) { return "from \'" + urls[dep] + "\'"; });',
    '      urls[key] = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));',
    '    }',
    '    var mod = await import(urls[bundle.entry]);',
    '    mod.serve(self, bundle.data);',
    '    self.postMessage({ op: "ready" });',
    '  } catch (err) { self.postMessage({ op: "init-error", error: String((err && err.message) || err) }); }',
    '};',
  ].join('\n');
  var INIT_TIMEOUT_MS = 30000;

  function CancelledError(reason) { var e = new Error(reason || 'cancelled'); e.cancelled = true; return e; }

  function create(opts) {
    opts = opts || {};
    var data = opts.data || {};
    var doc = global.document;
    var engineEl = doc ? doc.getElementById('fs-engine') : null;
    var reason = null;
    if (opts.disabled) reason = 'disabled';
    else if (!engineEl) reason = 'no-engine';
    else if (typeof global.Worker !== 'function' || typeof global.DecompressionStream !== 'function' || typeof global.Blob !== 'function' || !global.URL || typeof global.URL.createObjectURL !== 'function') reason = 'no-worker';

    var cache = new Map();
    var inflight = new Map(); // key -> promise
    var timings = [];
    var listeners = [];
    var seq = 0;
    var packed = null, bootUrl = null;
    var lanes = { main: null, background: null };
    var mainKey = null; // what the main lane is solving now
    var queue = [];     // background prefetch queue of [style, medium]
    var pumping = false;

    var key = function (style, medium) { return style + '@' + medium; };
    var emit = function () { var s = snapshot(); listeners.forEach(function (fn) { try { fn(s); } catch (_) {} }); };
    function snapshot() { return { available: !reason, reason: reason, busy: mainKey, cached: Array.from(cache.keys()) }; }

    // The pre-rendered combinations are in the cache from the start.
    Object.keys(data.combos || {}).forEach(function (k) {
      var v = data.combos[k], view = {};
      for (var f in v) view[f] = v[f];
      view.graph = data.graph;
      view.prebuilt = true;
      cache.set(k, view);
    });

    function spawn(name) {
      if (reason) return Promise.reject(new Error(reason));
      if (lanes[name]) return lanes[name].ready;
      if (!packed) {
        packed = engineEl.textContent;
        bootUrl = URL.createObjectURL(new Blob([BOOT], { type: 'text/javascript' }));
      }
      var lane = { worker: null, pending: new Map(), ready: null };
      lanes[name] = lane;
      lane.ready = new Promise(function (resolve, reject) {
        var w;
        try { w = new global.Worker(bootUrl); } catch (err) { reject(err); return; }
        lane.worker = w;
        var timer = setTimeout(function () { reject(new Error('the background engine did not start')); }, INIT_TIMEOUT_MS);
        w.onmessage = function (e) {
          var m = e.data || {};
          if (m.op === 'ready') { clearTimeout(timer); resolve(); return; }
          if (m.op === 'init-error') { clearTimeout(timer); reject(new Error(m.error)); return; }
          var job = lane.pending.get(m.id);
          if (!job) return;
          lane.pending.delete(m.id);
          if (m.ok) job.resolve(m); else job.reject(new Error(m.error));
        };
        w.onerror = function (e) { clearTimeout(timer); if (e && e.preventDefault) e.preventDefault(); reject(new Error((e && e.message) || 'the background engine failed')); };
        w.postMessage({ op: 'init', packed: packed });
      }).catch(function (err) {
        // A browser that cannot start the worker at all keeps the pre-rendered figure.
        if (lanes[name] === lane) { kill(name); reason = 'worker-failed'; emit(); }
        throw err;
      });
      return lane.ready;
    }

    function kill(name, why) {
      var lane = lanes[name];
      if (!lane) return;
      lanes[name] = null;
      try { lane.worker && lane.worker.terminate(); } catch (_) {}
      lane.pending.forEach(function (job) { job.reject(CancelledError(why)); });
      lane.pending.clear();
    }

    function request(name, msg) {
      return spawn(name).then(function () {
        var lane = lanes[name];
        if (!lane) throw CancelledError('cancelled');
        return new Promise(function (resolve, reject) {
          var id = ++seq;
          lane.pending.set(id, { resolve: resolve, reject: reject });
          msg.id = id;
          lane.worker.postMessage(msg);
        });
      });
    }

    function remember(k, m, nodes) {
      var view = m.view;
      view.ms = m.ms;
      cache.set(k, view);
      timings.push(m.ms);
      return view;
    }

    // Solve style × medium. Resolves with a view: { key, style, medium, svg, scene,
    // graph, subscenes, status, gates, diagnostics, labelSize, dark, ms }.
    // A newer produce() on the main lane cancels this one (rejects with .cancelled).
    function produce(style, medium) {
      var k = key(style, medium);
      if (cache.has(k)) return Promise.resolve(cache.get(k));
      if (inflight.has(k)) return inflight.get(k);
      if (mainKey && mainKey !== k) cancel('superseded');
      mainKey = k;
      emit();
      var p = request('main', { op: 'produce', style: style, medium: medium })
        .then(function (m) { return remember(k, m); })
        .finally(function () { inflight.delete(k); if (mainKey === k) { mainKey = null; emit(); } });
      inflight.set(k, p);
      return p;
    }

    function cancel(why) {
      if (!mainKey) return false;
      var k = mainKey;
      mainKey = null;
      inflight.delete(k);
      kill('main', why || 'cancelled');
      emit();
      return true;
    }

    // Fill the cache in the background, one combination at a time.
    // opts.replace: the new list replaces what is still queued (the run in
    // progress finishes and is kept).
    function prefetch(list, opts) {
      if (reason) return;
      if (opts && opts.replace) queue.length = 0;
      (list || []).forEach(function (pair) {
        var k = key(pair[0], pair[1]);
        if (!cache.has(k) && !queue.some(function (q) { return key(q[0], q[1]) === k; })) queue.push(pair);
      });
      pump();
    }
    function stopPrefetch() { queue.length = 0; kill('background', 'stopped'); pumping = false; }
    function pump() {
      if (pumping || reason) return;
      var next = queue.shift();
      if (!next) return;
      var k = key(next[0], next[1]);
      if (cache.has(k) || inflight.has(k)) { pump(); return; }
      pumping = true;
      var p = request('background', { op: 'produce', style: next[0], medium: next[1] })
        .then(function (m) { remember(k, m); emit(); return cache.get(k); })
        .finally(function () { inflight.delete(k); pumping = false; pump(); });
      inflight.set(k, p);
      p.catch(function () {});
    }

    function b64ToBytes(b64) {
      var bin = atob(b64), out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }

    // Office files follow the combination on screen. The recommended one is in the page.
    var MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', drawio: 'application/xml', excalidraw: 'application/json' };
    function exportFile(style, medium, format) {
      var k = key(style, medium), pre = data.exports;
      if (pre && pre.key === k) {
        var body = format === 'pptx' ? b64ToBytes(pre.pptxBase64) : format === 'drawio' ? pre.drawioXml : format === 'excalidraw' ? pre.excalidrawJson : null;
        if (body) return Promise.resolve({ ext: format, mime: MIME[format], blob: new Blob([body], { type: MIME[format] }), prebuilt: true });
      }
      if (reason) return Promise.reject(new Error(reason));
      return request('main', { op: 'export', style: style, medium: medium, format: format }).then(function (m) {
        return { ext: m.file.ext, mime: m.file.mime, blob: new Blob([m.file.data], { type: m.file.mime }), ms: m.ms };
      });
    }

    // Expected solve time for this figure: what it actually took here before,
    // otherwise a rough curve from measured runs (40 nodes ≈ 0.4 s, 100 ≈ 16–22 s).
    function estimate(nodes) {
      if (timings.length) { var s = timings.slice().sort(function (a, b) { return a - b; }); return s[Math.floor(s.length / 2)]; }
      var n = Math.max(1, nodes || 1);
      return Math.max(300, Math.round(400 * Math.pow(n / 40, 4)));
    }

    // The command that reproduces a combination from the command line.
    function command(style, medium, to) {
      return 'fig export ' + (data.source || 'figure.fig.json') + ' --style ' + style + ' --medium ' + medium + ' --to ' + (to || 'pdf,svg,png');
    }

    return {
      get available() { return !reason; },
      get reason() { return reason; },
      get busy() { return mainKey; },
      key: key,
      cached: function (style, medium) { return cache.get(key(style, medium)) || null; },
      produce: produce,
      cancel: cancel,
      prefetch: prefetch,
      stopPrefetch: stopPrefetch,
      exportFile: exportFile,
      estimate: estimate,
      command: command,
      subscribe: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
      lanes: function () { return { main: !!lanes.main, background: !!lanes.background }; },
    };
  }

  global.FigureRuntime = { create: create };
})(typeof window !== 'undefined' ? window : self);
