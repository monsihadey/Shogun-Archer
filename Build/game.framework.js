/* Shogun Archers WebGL Framework Runtime — Poki HTML5 SDK v2 */
(function(w, d) {
  'use strict';

  var bar = d.getElementById('splash-bar-fill');
  var pct = d.getElementById('splash-pct');
  var splash = d.getElementById('studio-splash');

  function setProg(v, label) {
    if (bar) bar.style.width = v + '%';
    if (pct) pct.textContent = (label || 'LOADING ENGINE') + ' • ' + v + '%';
  }

  // Prevent arrow keys / spacebar from scrolling host page on Poki
  w.addEventListener('keydown', function(ev) {
    if (['ArrowDown', 'ArrowUp', ' '].indexOf(ev.key) > -1) ev.preventDefault();
  }, false);

  w.__SA_POKI_READY__ = false;
  w.__SA_POKI_INIT__ = null;

  function initPoki() {
    if (w.__SA_POKI_INIT__) return w.__SA_POKI_INIT__;
    try {
      if (w.PokiSDK && typeof w.PokiSDK.init === 'function') {
        w.__SA_POKI_INIT__ = w.PokiSDK.init().then(function() {
          w.__SA_POKI_READY__ = true;
          return true;
        }).catch(function() {
          // Adblock or offline fallback — game must still load and run smoothly!
          w.__SA_POKI_READY__ = true;
          return false;
        });
        return w.__SA_POKI_INIT__;
      }
    } catch (_) {}
    w.__SA_POKI_READY__ = true;
    return Promise.resolve(false);
  }

  setProg(32, 'INITIALIZING POKI SDK');
  initPoki();

  function loadCoreScript() {
    setProg(68, 'LOADING 3D ENGINE');
    var s = d.createElement('script');
    s.src = './Build/game.core.js';
    s.async = false;
    s.onload = function() {
      setProg(100, 'READY');
      initPoki().then(function() {
        try {
          if (w.PokiSDK && typeof w.PokiSDK.gameLoadingFinished === 'function') {
            w.PokiSDK.gameLoadingFinished();
          }
        } catch (_) {}
      });
      setTimeout(function() { if (splash) splash.classList.add('splash-done'); }, 480);
    };
    s.onerror = function(err) {
      setProg(100, 'SCRIPT LOAD ERROR');
      console.error('Failed to load ./Build/game.core.js', err);
    };
    d.body.appendChild(s);
  }

  if (d.readyState === 'complete' || d.readyState === 'interactive') {
    setTimeout(loadCoreScript, 30);
  } else {
    d.addEventListener('DOMContentLoaded', function() { setTimeout(loadCoreScript, 30); });
  }
})(window, document);
