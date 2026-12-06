// Runs on the audio thread. No sound is sent to the destination: only bounded
// mono PCM crosses its MessagePort, including a partial block when Stop arrives.
class ComputerMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(2048); this.used = 0; this.total = 0; this.stopped = false;
    this.port.onmessage = ({data}) => { if (data?.type === 'stop') this.finish('stop'); };
  }
  flush() {
    if (!this.used) return;
    const samples = this.buffer.slice(0, this.used);
    this.port.postMessage({type: 'samples', firstSample: this.total - this.used, samples}, [samples.buffer]);
    this.used = 0;
  }
  finish(reason) {
    if (this.stopped) return;
    this.stopped = true; this.flush();
    this.port.postMessage({type: 'stopped', reason, samples: this.total});
  }
  process(inputs) {
    if (this.stopped) return false;
    const channels = inputs[0] || [], length = channels[0]?.length || 0;
    const count = Math.min(length, 30 * sampleRate - this.total);
    for (let i = 0; i < count; i++) {
      let value = 0;
      for (const channel of channels) value += Number.isFinite(channel[i]) ? channel[i] : 0;
      value /= channels.length;
      this.buffer[this.used++] = Math.round(Math.max(-1, Math.min(1, value)) * (value < 0 ? 32768 : 32767));
      this.total++;
      if (this.used === this.buffer.length) this.flush();
    }
    if (this.total >= 30 * sampleRate) this.finish('limit');
    return !this.stopped;
  }
}
registerProcessor('p4-computer-microphone', ComputerMicrophone);
