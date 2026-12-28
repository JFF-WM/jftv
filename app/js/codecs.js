// What is inside jff's frames: H.264 and H.265 with start codes (Annex B), or AV1.
const Codecs = (() => {
  const hex = (byte) => (byte < 16 ? "0" : "") + byte.toString(16);

  /** The units between the start codes. */
  function units(data) {
    const found = [];
    let start = -1;
    for (let i = 0; i + 2 < data.length; i++) {
      if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
      if (start >= 0) found.push(data.subarray(start, end(data, i)));
      start = i + 3;
      i += 2;
    }
    if (start >= 0) found.push(data.subarray(start, end(data, data.length)));
    return found;
  }

  // zeros before a start code belong to it
  function end(data, at) {
    while (at > 0 && data[at - 1] === 0) at--;
    return at;
  }

  const h264Type = (unit) => unit[0] & 31;
  const hevcType = (unit) => (unit[0] >> 1) & 63;

  /** Without the bytes that keep start codes out of a unit. */
  function plain(unit, length) {
    const bytes = [];
    for (let i = 0, zeros = 0; i < unit.length && bytes.length < length; i++) {
      if (zeros >= 2 && unit[i] === 3) zeros = 0;
      else {
        zeros = unit[i] === 0 ? zeros + 1 : 0;
        bytes.push(unit[i]);
      }
    }
    return bytes;
  }

  function h264(data) {
    const sps = units(data).find((unit) => h264Type(unit) === 7);
    return sps ? `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}` : null;
  }

  function hevc(data, name = "hev1") {
    const unit = units(data).find((unit) => hevcType(unit) === 33);
    if (!unit) return null;
    const sps = plain(unit.subarray(2), 13);
    if (sps.length < 13) return null;
    let fits = 0; // the compatibility flags, the first one is the lowest bit
    for (let n = 0; n < 32; n++) if (sps[2 + (n >> 3)] & (0x80 >> (n & 7))) fits += Math.pow(2, n);
    const limits = sps.slice(6, 12);
    while (limits.length && !limits[limits.length - 1]) limits.pop();
    const profile = ["", "A", "B", "C"][sps[1] >> 6] + (sps[1] & 31);
    const level = (sps[1] & 32 ? "H" : "L") + sps[12];
    return [name, profile, fits.toString(16), level].concat(limits.map((byte) => byte.toString(16))).join(".");
  }

  /** The units of an AV1 frame: {type, whole, inside}. */
  function obus(data) {
    const found = [];
    for (let at = 0; at < data.length; ) {
      const from = at;
      const head = data[at++];
      if (head & 4) at++;
      let size = 0;
      if (head & 2) {
        for (let shift = 0, more = true; more && shift < 35; shift += 7) {
          more = (data[at] & 128) !== 0;
          size += (data[at++] & 127) * Math.pow(2, shift);
        }
      } else size = data.length - at;
      found.push({ type: (head >> 3) & 15, whole: data.subarray(from, at + size), inside: data.subarray(at, at + size) });
      at += size;
    }
    return found;
  }

  /** The start of an AV1 sequence header. jff makes 8 bits for what is no HDR. */
  function sequence(data) {
    let at = 0;
    const bits = (count) => {
      let value = 0;
      for (; count > 0; count--, at++) value = value * 2 + ((data[at >> 3] >> (7 - (at & 7))) & 1);
      return value;
    };
    const profile = bits(3);
    bits(1);
    let level;
    let tier = 0;
    if (bits(1)) level = bits(5);
    else {
      if (bits(1)) {
        bits(64);
        if (bits(1)) {
          let zeros = 0;
          while (zeros < 32 && !bits(1)) zeros++;
          bits(zeros);
        }
        if (bits(1)) bits(47);
      }
      bits(1 + 5 + 12);
      level = bits(5);
      if (level > 7) tier = bits(1);
    }
    return { profile, level, tier };
  }

  function av1(data) {
    const unit = obus(data).find((unit) => unit.type === 1);
    if (!unit) return null;
    const { profile, level, tier } = sequence(unit.inside);
    return `av01.${profile}.${level < 10 ? "0" : ""}${level}${tier ? "H" : "M"}.08`;
  }

  /** The codec string of a keyframe, null when it has no parameters. */
  function codecOf(data, video) {
    return video === "hevc" ? hevc(data) : video === "av1" ? av1(data) : h264(data);
  }

  return { units, plain, obus, sequence, h264Type, hevcType, codecOf, hevc };
})();

if (typeof module !== "undefined") module.exports = Codecs;
