/**
 * The "you're needed" chime: two soft, rising sine notes, synthesized on the
 * fly so there is no audio asset to ship. Quiet and short by design — it has
 * to be noticeable over a paused video without being startling.
 */

let context: AudioContext | null = null

function note(ctx: AudioContext, frequency: number, start: number, duration: number): void {
  const oscillator = ctx.createOscillator()
  const gain = ctx.createGain()
  oscillator.type = 'sine'
  oscillator.frequency.value = frequency
  // Fast, click-free attack and a long exponential tail: a bell-like "ping".
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  oscillator.connect(gain).connect(ctx.destination)
  oscillator.start(start)
  oscillator.stop(start + duration + 0.05)
}

/** Play the chime. Never throws — a missing audio device must not block the call-back. */
export function playAttentionPing(): void {
  try {
    context ??= new AudioContext()
    void context.resume()
    const now = context.currentTime
    note(context, 659.25, now, 0.5) // E5
    note(context, 987.77, now + 0.13, 0.75) // B5
  } catch {
    // No audio output available.
  }
}
