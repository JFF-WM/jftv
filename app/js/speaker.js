// The sound of the window in front, from `/ws/audio`: 16 bit samples, played as they come.
class Speaker {
  constructor(delay) {
    this.delay = delay; // gives how far behind the picture is, in seconds
    this.on = true;
    this.window = null;
    this.socket = null;
    this.context = null;
    this.at = 0;
  }

  listen(id) {
    const next = id === undefined ? null : id;
    if (next === this.window) return;
    this.window = next;
    this.connect();
  }

  toggle() {
    this.on = !this.on;
    this.connect();
    return this.on;
  }

  connect() {
    if (this.socket) this.socket.close();
    this.socket = null;
    if (!this.on || this.window === null) return;
    const socket = new WebSocket(Pc.socketUrl(`/ws/audio/${this.window}`));
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      if (typeof data !== "string") return this.play(new Int16Array(data));
      const { audio } = JSON.parse(data);
      if (audio) this.prepare(audio);
    };
    socket.onclose = () => {
      // the window may only have been without sound for a moment
      if (this.socket === socket) setTimeout(() => this.socket === socket && this.connect(), 3000);
    };
  }

  prepare({ rate, channels }) {
    this.channels = channels;
    this.rate = rate;
    if (this.context && this.context.sampleRate !== rate) {
      this.context.close();
      this.context = null;
    }
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      try {
        this.context = new Context({ sampleRate: rate, latencyHint: "interactive" });
      } catch (error) {
        this.context = new Context();
      }
    }
    this.context.resume();
    this.at = 0;
  }

  play(samples) {
    const { context, channels } = this;
    const frames = Math.floor(samples.length / channels);
    if (!context || !frames) return;
    const now = context.currentTime;
    const behind = Math.min(0.5, 0.05 + this.delay());
    // it ran dry, or piled up: start again just behind the picture
    if (this.at < now + 0.005) this.at = now + behind;
    else if (this.at > now + behind + 0.12) return;
    const buffer = context.createBuffer(channels, frames, this.rate);
    for (let c = 0; c < channels; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0, from = c; i < frames; i++, from += channels) out[i] = samples[from] / 32768;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(this.at);
    this.at += frames / this.rate;
  }

  close() {
    this.window = null;
    this.connect();
    if (this.context) this.context.close();
    this.context = null;
  }
}
