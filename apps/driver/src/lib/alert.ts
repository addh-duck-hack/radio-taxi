/**
 * Timbre de oferta: pitido con Web Audio (sin archivos) + vibración. El navegador solo deja
 * sonar audio después de que el usuario tocó la pantalla, por eso `unlockAudio()` se llama en
 * el login y en el interruptor de disponible.
 */
let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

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

export function startRinging() {
  if (timer) return;
  const ring = () => {
    beep();
    navigator.vibrate?.([400, 150, 400]);
  };
  ring();
  timer = setInterval(ring, 1500);
}

export function stopRinging() {
  if (timer) clearInterval(timer);
  timer = null;
  navigator.vibrate?.(0);
}
