// Relógio do app. No modo simulado pode andar acelerado (?mock=1&vel=60: 1 s real = 1 min).

let speed = 1;
let realBase = Date.now();
let simBase = realBase;

export function setSpeed(s) {
  const t = now();
  speed = s > 0 ? s : 1;
  realBase = Date.now();
  simBase = t;
}

export const getSpeed = () => speed;

export function now() {
  return speed === 1 ? Date.now() : simBase + (Date.now() - realBase) * speed;
}
