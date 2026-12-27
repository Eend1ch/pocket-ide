(function () {
  try {
    var raw = window.localStorage.getItem('pocket-ide:theme-snapshot');
    if (!raw) return;
    var snap = JSON.parse(raw);
    if (!snap || typeof snap !== 'object') return;
    var root = document.documentElement;
    var pref = snap.modePreference;
    if (pref === 'dark' || pref === 'light') {
      root.setAttribute('data-theme', pref);
    } else {
      root.removeAttribute('data-theme');
    }
    if (typeof snap.themeId === 'string' && snap.themeId) {
      root.setAttribute('data-theme-id', snap.themeId);
    }
    var resolved =
      pref === 'light'
        ? 'light'
        : pref === 'dark'
          ? 'dark'
          : typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark';
    root.style.colorScheme = resolved;
    var vars = resolved === 'light' ? snap.lightVars : snap.darkVars;
    if (vars && typeof vars === 'object') {
      var keys = Object.keys(vars);
      for (var i = 0; i < keys.length; i += 1) {
        var key = keys[i];
        var val = vars[key];
        if (typeof val === 'string' && key.indexOf('--') === 0) {
          root.style.setProperty(key, val);
        }
      }
      var headerColor = vars['--bg-header'] || vars['--bg-primary'];
      if (typeof headerColor === 'string' && headerColor) {
        var metas = document.querySelectorAll('meta[name="theme-color"]');
        for (var j = 0; j < metas.length; j += 1) {
          metas[j].setAttribute('content', headerColor);
        }
      }
    }
  } catch (_err) {
    // Ignore storage or JSON errors during early boot
  }
})();
