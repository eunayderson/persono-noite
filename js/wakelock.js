// Mantém a tela acesa durante a noite (Screen Wake Lock). O navegador solta a trava
// quando a página fica oculta; ao voltar a ficar visível, pedimos de novo.

let lock = null;
let wanted = false;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn(wakeState()));

export const wakeSupported = () => typeof navigator !== "undefined" && "wakeLock" in navigator;

export function wakeState() {
  if (!wakeSupported()) return "sem suporte";
  return lock ? "ativa" : wanted ? "aguardando" : "desligada";
}

export function onWakeChange(fn) { listeners.add(fn); }

async function acquire() {
  if (!wakeSupported() || lock || document.visibilityState !== "visible") return;
  try {
    lock = await navigator.wakeLock.request("screen");
    lock.addEventListener("release", () => { lock = null; notify(); });
  } catch {
    lock = null;
  }
  notify();
}

export async function keepAwake(on) {
  wanted = on;
  if (on) return acquire();
  const l = lock;
  lock = null;
  try { await l?.release(); } catch { /* já solta */ }
  notify();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (wanted && document.visibilityState === "visible") acquire();
  });
}
