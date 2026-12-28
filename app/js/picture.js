// Shows jff's frames, in one of two ways: each frame decoded and drawn at once (WebCodecs), or through
// the TV's own video player (Media Source), which every model has and which adds a little delay.
const FRAME_HEAD = 20;

/** The head jff puts before a frame. */
function readFrame(buffer) {
  const head = new DataView(buffer);
  return {
    flags: head.getUint32(4),
    width: head.getUint16(8),
    height: head.getUint16(10),
    time: head.getUint32(12) * 4294967296 + head.getUint32(16), // microseconds
    data: new Uint8Array(buffer, FRAME_HEAD),
  };
}

/** What both have in common. `events`: keyframe(), refuse(video), slow(). */
class Picture {
  constructor(element, events) {
    this.element = element;
    this.events = events;
    this.video = "h264";
    this.width = 0;
    this.height = 0;
    this.needKey = true;
    this.asked = 0;
    this.failed = 0; // times in a row without a picture
    this.frames = 0; // that came since the last look
    this.setup = "";
    element.hidden = false;
  }

  /** Another stream begins, of `video`: h264, hevc or av1. */
  restart(video) {
    this.stop();
    this.video = video || "h264";
    this.failed = 0;
    this.needKey = true;
  }

  frame(buffer) {
    const frame = readFrame(buffer);
    if (frame.flags & 2 || !frame.data.length) return;
    const key = (frame.flags & 1) !== 0;
    if (this.needKey && !key) return this.wantKey();
    if (key) {
      const codec = Codecs.codecOf(frame.data, this.video);
      if (!codec && !this.setup) return this.lost();
      const setup = `${codec} ${frame.width}x${frame.height}`;
      if (codec && setup !== this.setup) {
        this.stop();
        this.width = frame.width;
        this.height = frame.height;
        if (!this.prepare(codec, frame)) return this.lost();
        this.setup = setup;
      }
    }
    this.needKey = false;
    this.frames++;
    this.show(frame, key);
  }

  lost() {
    this.stop();
    this.needKey = true;
    if (++this.failed >= 3) {
      this.failed = 0;
      return this.events.refuse(this.video);
    }
    this.wantKey();
  }

  wantKey() {
    this.needKey = true;
    const now = performance.now();
    if (now - this.asked < 500) return;
    this.asked = now;
    this.events.keyframe();
  }

  close() {
    this.stop();
    this.element.hidden = true;
  }
}

/** Every frame decoded and drawn as soon as it is there. */
class FastPicture extends Picture {
  constructor(canvas, events) {
    super(canvas, events);
    this.context = canvas.getContext("2d", { alpha: false, desynchronized: true });
    this.decoder = null;
    this.late = []; // when frames had to be left out
    this.given = new Map(); // time of a frame -> when the decoder got it
    this.took = 0; // ms from there to the screen, smoothed
    this.heavy = 0; // frames in a row that took too long
    this.drawn = 0;
    this.next = null; // the newest picture, not on the screen yet
  }

  get delay() {
    return this.took / 1000;
  }

  /** A decoder can take every frame and still be far behind. */
  timed(time) {
    const now = performance.now();
    if (this.given.has(time)) this.took += (now - this.given.get(time) - this.took) * 0.1;
    this.given.forEach((_, one) => one <= time && this.given.delete(one));
    this.heavy = this.took > 150 ? this.heavy + 1 : 0;
    if (this.heavy < 90) return;
    this.heavy = 0;
    this.events.slow();
  }

  prepare(codec, frame) {
    this.element.width = frame.width;
    this.element.height = frame.height;
    const decoder = new VideoDecoder({
      output: (image) => {
        if (this.decoder !== decoder) return image.close();
        this.failed = 0;
        this.timed(image.timestamp);
        // two in one refresh of the screen: drawing the older one would be for nothing
        if (this.next) this.next.close();
        else requestAnimationFrame(() => this.draw());
        this.next = image;
      },
      error: () => this.decoder === decoder && this.lost(),
    });
    try {
      decoder.configure({ codec, codedWidth: frame.width, codedHeight: frame.height, optimizeForLatency: true });
    } catch (error) {
      return false;
    }
    this.decoder = decoder;
    return true;
  }

  draw() {
    const image = this.next;
    this.next = null;
    if (!image) return;
    this.context.drawImage(image, 0, 0, this.element.width, this.element.height);
    image.close();
    this.drawn++;
  }

  show(frame, key) {
    if (!key && this.decoder.decodeQueueSize > 6) {
      // it cannot keep up. Now and then is the network, again and again is the TV
      const now = performance.now();
      this.late = this.late.filter((then) => now - then < 15000).concat(now);
      if (this.late.length >= 5) {
        this.late = [];
        return this.events.slow();
      }
      return this.wantKey();
    }
    this.given.set(frame.time, performance.now());
    try {
      this.decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: frame.time, data: frame.data }));
    } catch (error) {
      this.lost();
    }
  }

  stop() {
    const decoder = this.decoder;
    this.decoder = null;
    this.setup = "";
    this.given.clear();
    this.took = this.heavy = 0;
    if (this.next) this.next.close();
    this.next = null;
    if (decoder && decoder.state !== "closed") decoder.close();
  }

  close() {
    super.close();
    this.context.fillRect(0, 0, this.element.width, this.element.height);
  }
}

/** The TV's video player, fed with one frame at a time and kept at the newest one. */
class PlayerPicture extends Picture {
  constructor(video, events) {
    super(video, events);
    this.source = null;
    this.buffer = null;
    video.muted = true; // the sound comes on its own way
    // how far behind this TV may be. Some keep half a second or more for themselves: jumping would not
    // help there, only make it stutter. It is learned, and tried a little lower the next time
    this.allowed = Math.max(0.45, Store.read("behind", 0.45) * 0.7);
    this.rates = !/web0s/i.test(navigator.userAgent); // a TV does not play faster, or stops to do it
    this.seen = []; // [when, how far behind] of the last second
    this.stops = 0; // times it ran dry or jumped, since the last look
    // what is kept in reserve, so that a frame that comes late does not stop the picture: seconds
    this.reserve = Math.max(0.06, Store.read("kept", 0.06) * 0.7);
    this.dry = []; // when it ran out of frames
    this.filling = 0; // since when it waits for the reserve
    this.filled = 0;
    this.low = 0; // how far behind it says it is when it has nothing left: not 0 on every TV
    video.onwaiting = () => {
      this.ranDry = !!this.source;
      this.low = this.delay;
    };
    video.onerror = () => this.source && this.lost();
  }

  get delay() {
    const ranges = this.element.buffered;
    return ranges.length ? Math.max(0, ranges.end(ranges.length - 1) - this.element.currentTime) : 0;
  }

  prepare(codec, frame) {
    const head = Mp4.head(frame.data, this.video, frame.width, frame.height);
    const kind = `video/mp4; codecs="${codec.replace("hev1", "hvc1")}"`;
    if (!head || !MediaSource.isTypeSupported(kind)) return false;
    const source = new MediaSource();
    this.source = source;
    this.waiting = [head];
    this.number = 0;
    this.end = 0;
    this.last = null;
    this.jumped = 0;
    this.cleaned = 0;
    this.seen = [];
    this.dry = [];
    this.filling = 0;
    this.ranDry = false;
    this.url = URL.createObjectURL(source);
    source.addEventListener("sourceopen", () => {
      if (this.source !== source || this.buffer) return;
      try {
        source.duration = Infinity;
        this.buffer = source.addSourceBuffer(kind);
      } catch (error) {
        return this.lost();
      }
      this.buffer.addEventListener("updateend", () => this.source === source && this.updated());
      this.feed();
    });
    this.element.src = this.url;
    return true;
  }

  show(frame, key) {
    // each frame lasts as long as the one before it took to come. After a pause of the picture only a
    // moment, or the player would sit through the pause
    const gap = this.last === null ? 0 : ((frame.time - this.last) * Mp4.RATE) / 1e6;
    const duration = Math.round(Math.min(Math.max(gap, Mp4.RATE / 240), Mp4.RATE / 25));
    this.last = frame.time;
    const now = performance.now();
    // a PC whose picture stands still makes no frames: that is no stop
    if (this.ranDry && gap < Mp4.RATE / 8) this.stopped(now);
    this.ranDry = false;
    this.waiting.push(Mp4.fragment(frame.data, this.video, key, ++this.number, this.end, duration));
    this.end += duration;
    this.feed();
  }

  feed() {
    if (!this.buffer || this.buffer.updating || !this.waiting.length) return;
    const data = this.waiting.length === 1 ? this.waiting[0] : Mp4.join(this.waiting);
    this.waiting = [];
    try {
      this.buffer.appendBuffer(data);
    } catch (error) {
      this.lost();
    }
  }

  updated() {
    const video = this.element;
    if (this.number) this.failed = 0;
    if (this.filling && (this.delay >= this.reserve || performance.now() - this.filling > 1500)) this.filling = 0;
    if (video.paused && !this.filling) {
      const playing = video.play();
      if (playing) playing.catch(() => {});
    }
    this.catchUp();
    const now = performance.now();
    if (now - this.cleaned > 20000 && video.currentTime > 15 && !this.buffer.updating) {
      this.cleaned = now;
      this.buffer.remove(0, video.currentTime - 10);
      return; // its updateend comes here again
    }
    this.feed();
  }

  /** It ran out of frames while they came. Now and then is nothing, more often needs a reserve. */
  stopped(now) {
    this.stops++;
    this.dry = this.dry.filter((when) => now - when < 4000).concat(now);
    if (this.dry.length < 3 || this.filling) return;
    this.dry = [];
    const more = now - this.filled < 20000 ? 1.6 : 1;
    // never more than a quarter of a second over what this TV keeps anyway: a game has to react
    this.reserve = Math.min(this.low + 0.25, Math.max(this.reserve * more, this.low + 0.08 * more));
    Store.write("kept", this.reserve);
    this.filling = this.filled = now;
    this.element.pause();
  }

  /** Behind by a little: play faster, where that works. By much: jump to the newest frame. */
  catchUp() {
    if (this.filling) return;
    const video = this.element;
    const now = performance.now();
    const allowed = Math.max(this.allowed, this.reserve + 0.3);
    this.seen = this.seen.filter(([when]) => now - when < 1000);
    this.seen.push([now, this.delay]);
    // the clock of a TV's player goes in steps: only what is late all the time is late
    const behind = this.seen.reduce((least, [, one]) => Math.min(least, one), Infinity);
    if (behind > allowed && now - this.seen[0][0] > 700 && now - this.jumped > 2000) {
      if (this.jumped && now - this.jumped < 10000) {
        this.allowed = Math.min(3, Math.max(allowed * 1.5, behind * 1.25));
        Store.write("behind", this.allowed);
        this.jumped = now;
        return;
      }
      this.jumped = now;
      this.stops++;
      this.seen = [];
      video.currentTime = video.buffered.end(video.buffered.length - 1) - this.reserve;
      return;
    }
    if (!this.rates) return;
    const rate = behind > this.reserve + 0.08 ? 1.1 : 1;
    if (video.playbackRate !== rate) video.playbackRate = rate;
  }

  /** Frames the player has shown so far, null when the TV does not count them. */
  get drawn() {
    const quality = this.element.getVideoPlaybackQuality && this.element.getVideoPlaybackQuality();
    return quality && quality.totalVideoFrames ? quality.totalVideoFrames - quality.droppedVideoFrames : null;
  }

  stop() {
    this.setup = "";
    if (!this.source) return;
    this.source = null;
    this.buffer = null;
    this.waiting = [];
    this.element.removeAttribute("src");
    this.element.load();
    URL.revokeObjectURL(this.url);
  }
}

/** What this TV can do: {way: "fast"|"player", formats: [...]}, the best first. */
async function videoAbilities(wish, width, height, refused) {
  const player = "MediaSource" in window;
  let fast = false;
  let hard = false; // the TV has a chip for it, that a page may use
  if ("VideoDecoder" in window && !refused.has("fast")) {
    const asked = { codec: "avc1.640033", codedWidth: width, codedHeight: height };
    const can = async (more) => {
      try {
        return (await VideoDecoder.isConfigSupported(Object.assign({}, asked, more))).supported;
      } catch (error) {
        return false;
      }
    };
    hard = await can({ hardwareAcceleration: "prefer-hardware" });
    // drawn pictures are 1080p on a TV, only its player shows more
    if (!player || wish === "fast" || (wish === "auto" && height <= 1080)) fast = hard || (await can());
  }
  if (!fast && !player) throw new Error("This TV cannot show the picture");
  const names = { hevc: "1.6.L153.B0", av1: "av01.0.12M.08" };
  const formats = [];
  for (const video of ["hevc", "av1"]) {
    if (refused.has(video)) continue;
    try {
      if (fast) {
        const codec = video === "hevc" ? `hev1.${names.hevc}` : names.av1;
        const found = await VideoDecoder.isConfigSupported({ codec, codedWidth: width, codedHeight: height, hardwareAcceleration: "prefer-hardware" });
        const { powerEfficient } = await navigator.mediaCapabilities.decodingInfo({
          type: "file",
          video: { contentType: `video/mp4; codecs="${codec}"`, width, height, framerate: 60, bitrate: 20000000 },
        });
        if (found.supported && powerEfficient) formats.push(video);
      } else if (video === "hevc" && MediaSource.isTypeSupported(`video/mp4; codecs="hvc1.${names.hevc}"`)) formats.push(video);
    } catch (error) { /* it does not know the name */ }
  }
  return { way: fast ? "fast" : "player", hard, formats: formats.concat("h264") };
}

if (typeof module !== "undefined") module.exports = { readFrame };
