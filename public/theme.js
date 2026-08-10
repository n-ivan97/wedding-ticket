// Applique les couleurs du mariage (réglées dans l'espace organisateur) et
// expose les infos de l'événement à toutes les pages.
(function () {
  function shade(hex, p) {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const t = p < 0 ? 0 : 255, a = Math.min(1, Math.abs(p));
    r = Math.round((t - r) * a) + r;
    g = Math.round((t - g) * a) + g;
    b = Math.round((t - b) * a) + b;
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  // Déduit les deux initiales du couple à partir du nom de l'événement.
  // "Syntyche & Ivan" -> ["S", "I"]
  window.coupleInitials = function (name) {
    if (!name) return [];
    let parts = String(name)
      .split(/\s*&\s*|\s+et\s+/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 2) parts = String(name).trim().split(/\s+/);
    return parts.slice(0, 2).map((p) => (p[0] || '').toUpperCase());
  };

  window.applyTheme = function (primary, secondary) {
    const s = document.documentElement.style;
    if (primary) {
      s.setProperty('--orange', primary);
      s.setProperty('--orange-deep', shade(primary, -0.18));
      s.setProperty('--orange-soft', shade(primary, 0.82));
    }
    if (secondary) {
      s.setProperty('--gold', secondary);
      s.setProperty('--gold-deep', shade(secondary, -0.2));
    }
  };

  // Récupère les réglages une fois ; les pages peuvent await window.eventReady.
  window.eventReady = fetch('/api/event')
    .then((r) => r.json())
    .then((s) => {
      window.__EVENT__ = s;
      window.applyTheme(s.colorPrimary, s.colorSecondary);
      return s;
    })
    .catch(() => ({}));
})();
