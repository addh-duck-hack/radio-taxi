/**
 * Timbre de oferta: pitido con Web Audio (sin archivos) + vibración. El navegador solo deja
 * sonar audio después de que el usuario tocó la pantalla, por eso `unlockAudio()` se llama en
 * el login y en el interruptor de disponible.
 */
let ctx: AudioContext | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];

export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    // Sin Web Audio: solo vibra
  }
}

function beep() {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const [offset, freq] of [
    [0, 880],
    [0.22, 1175],
  ] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t + offset);
    gain.gain.exponentialRampToValueAtTime(0.4, t + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t + offset);
    osc.stop(t + offset + 0.21);
  }
}

/** Cada cuánto se repite el timbre mientras la oferta espera respuesta. */
const RING_EVERY_MS = 10_000;
/** En los últimos segundos vibra sin parar (y pita cada segundo) para que no se le pase. */
const FINAL_MS = 5_000;
const BUZZ: number[] = [400, 150, 400];

/**
 * Timbre de una oferta que vence en `remainingS` segundos: suena y vibra al llegar, se repite
 * cada 10 s y en los últimos 5 s vibra de corrido hasta que vence (o el conductor contesta).
 */
export function startRinging(remainingS: number) {
  stopRinging();
  const deadline = Date.now() + remainingS * 1000;
  const finalAt = deadline - FINAL_MS;

  const ring = () => {
    beep();
    navigator.vibrate?.(BUZZ);
  };
  const finalStretch = () => {
    const left = deadline - Date.now();
    if (left <= 0) return;
    navigator.vibrate?.(left);
    beep();
    timers.push(setInterval(beep, 1000));
  };

  if (Date.now() >= finalAt) {
    finalStretch();
    return;
  }
  ring();
  for (let at = Date.now() + RING_EVERY_MS; at < finalAt; at += RING_EVERY_MS) {
    timers.push(setTimeout(ring, at - Date.now()));
  }
  timers.push(setTimeout(finalStretch, finalAt - Date.now()));
}

export function stopRinging() {
  for (const t of timers) clearTimeout(t);
  timers = [];
  navigator.vibrate?.(0);
}
