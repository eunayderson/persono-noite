// Ajustes da pessoa (só neste aparelho). Taxa e marcadores mudam a conta da série;
// os pacotes brutos não mudam, então dá para recalcular uma noite com outros ajustes.

import { DEFAULT_SETTINGS } from "./night.js";

const KEY = "persono-noite-ajustes";

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    return sanitize({ ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) });
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s) {
  const clean = sanitize(s);
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch { /* armazenamento bloqueado */ }
  return clean;
}

export function sanitize(s) {
  const num = (v, d, lo, hi) => (Number.isFinite(+v) && +v >= lo && +v <= hi ? +v : d);
  return {
    hz: num(s.hz, DEFAULT_SETTINGS.hz, 1, 400),
    useMarkers: s.useMarkers !== false,
    lsbPerG: num(s.lsbPerG, DEFAULT_SETTINGS.lsbPerG, 8, 1024),
    intervalMin: num(s.intervalMin, DEFAULT_SETTINGS.intervalMin, 2, 20),
  };
}
