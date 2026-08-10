'use strict';

/**
 * Éclaircit (amount > 0) ou assombrit (amount < 0) une couleur hex.
 * amount ∈ [-1, 1]. Renvoie "#rrggbb". Tolérant aux entrées invalides.
 */
function shadeHex(hex, amount) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!m) return typeof hex === 'string' ? hex : '#000000';
  const n = parseInt(m[1], 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  const target = amount < 0 ? 0 : 255;
  const a = Math.min(1, Math.abs(amount));
  r = Math.round((target - r) * a) + r;
  g = Math.round((target - g) * a) + g;
  b = Math.round((target - b) * a) + b;
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

module.exports = { shadeHex };
