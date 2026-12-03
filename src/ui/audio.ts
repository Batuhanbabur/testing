// One square-wave voice per buzzer.
export class Buzzers {
  private ctx: AudioContext | null = null;
  private voices = new Map<string, { osc: OscillatorNode; gain: GainNode; freq: number }>();
  muted = false;

  /** Must be called from a user gesture (the Run button). */
  unlock() {
    this.ctx ??= new AudioContext();
    void this.ctx.resume();
  }

  tone(id: string, freq: number) {
    const v = this.voices.get(id);
    if (!freq || this.muted || !this.ctx) {
      if (v && v.freq) {
        v.gain.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.005);
        v.freq = 0;
      }
      return;
    }
    if (v) {
      if (v.freq !== freq) {
        v.osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
        v.gain.gain.setTargetAtTime(0.04, this.ctx.currentTime, 0.005);
        v.freq = freq;
      }
      return;
    }
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.value = 0.04;
    osc.connect(gain).connect(this.ctx.destination);
    osc.start();
    this.voices.set(id, { osc, gain, freq });
  }

  silence() {
    for (const id of this.voices.keys()) this.tone(id, 0);
  }
}
