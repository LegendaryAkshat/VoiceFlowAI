// Transfer short mono frames, tagged with the current turn to discard stale audio.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      this.turn = data;
      this.used = 0;
      this.frame = new Float32Array(2048);
    };
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input && this.turn) {
      for (const sample of input) {
        this.frame[this.used++] = sample * 32768;
        if (this.used === this.frame.length) {
          this.port.postMessage({ turn: this.turn, data: this.frame }, [
            this.frame.buffer,
          ]);
          this.frame = new Float32Array(2048);
          this.used = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("voiceflow-capture", Capture);
