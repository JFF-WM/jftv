// Packs jff's frames into fragmented MP4, one frame a fragment, for the TV's own video player.
const Mp4 = (() => {
  const C = typeof Codecs !== "undefined" ? Codecs : require("./codecs");
  const RATE = 90000;

  const bytes = (...numbers) => new Uint8Array(numbers);
  const u16 = (n) => [(n >> 8) & 255, n & 255];
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u64 = (n) => u32(Math.floor(n / 4294967296)).concat(u32(n % 4294967296));
  const text = (name) => Array.from(name).map((letter) => letter.charCodeAt(0));

  function join(parts) {
    const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.length;
    }
    return whole;
  }

  function box(name, ...parts) {
    const size = parts.reduce((sum, part) => sum + part.length, 8);
    return join([bytes(...u32(size), ...text(name)), ...parts]);
  }

  const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].reduce((all, n) => all.concat(u32(n)), []);

  function avcC(data) {
    const units = C.units(data);
    const sps = units.filter((unit) => C.h264Type(unit) === 7);
    const pps = units.filter((unit) => C.h264Type(unit) === 8);
    if (!sps.length || !pps.length) return null;
    const list = (all) => all.reduce((parts, unit) => parts.concat([bytes(...u16(unit.length)), unit]), []);
    const parts = [bytes(1, sps[0][1], sps[0][2], sps[0][3], 0xff, 0xe0 | sps.length), ...list(sps), bytes(pps.length), ...list(pps)];
    // the high profiles say again what they carry: 4:2:0 with 8 bits
    if ([100, 110, 122, 144].indexOf(sps[0][1]) >= 0) parts.push(bytes(0xfd, 0xf8, 0xf8, 0));
    return { entry: "avc1", config: box("avcC", ...parts) };
  }

  function hvcC(data) {
    const units = C.units(data);
    const sets = [32, 33, 34].map((type) => units.filter((unit) => C.hevcType(unit) === type));
    if (sets.some((set) => !set.length)) return null;
    const sps = C.plain(sets[1][0].subarray(2), 13);
    const layers = ((sps[0] >> 1) & 7) + 1;
    const parts = [bytes(1, ...sps.slice(1, 13), 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, (layers << 3) | ((sps[0] & 1) << 2) | 3, sets.length)];
    sets.forEach((set, n) => {
      parts.push(bytes(0x80 | (32 + n), ...u16(set.length)));
      for (const unit of set) parts.push(bytes(...u16(unit.length)), unit);
    });
    return { entry: "hvc1", config: box("hvcC", ...parts) };
  }

  function av1C(data) {
    const unit = C.obus(data).find((unit) => unit.type === 1);
    if (!unit) return null;
    const { profile, level, tier } = C.sequence(unit.inside);
    return { entry: "av01", config: box("av1C", bytes(0x81, (profile << 5) | level, (tier << 7) | 0x0c, 0), unit.whole) };
  }

  /** What comes before the first fragment, null when this frame has no parameters. */
  function head(data, video, width, height) {
    const sample = video === "hevc" ? hvcC(data) : video === "av1" ? av1C(data) : avcC(data);
    if (!sample) return null;
    const full = (name, ...parts) => box(name, bytes(0, 0, 0, 0), ...parts);
    const zeros = (count) => new Uint8Array(count);
    const entry = box(sample.entry, zeros(6), bytes(0, 1), zeros(16), bytes(...u16(width), ...u16(height), 0, 0x48, 0, 0, 0, 0x48, 0, 0), zeros(4), bytes(0, 1), zeros(32), bytes(0, 0x18, 0xff, 0xff), sample.config);
    const stbl = box("stbl", full("stsd", bytes(...u32(1)), entry), full("stts", zeros(4)), full("stsc", zeros(4)), full("stsz", zeros(8)), full("stco", zeros(4)));
    const dinf = box("dinf", full("dref", bytes(...u32(1)), box("url ", bytes(0, 0, 0, 1))));
    const minf = box("minf", box("vmhd", bytes(0, 0, 0, 1), zeros(8)), dinf, stbl);
    const mdia = box("mdia", full("mdhd", zeros(8), bytes(...u32(RATE)), zeros(4), bytes(0x55, 0xc4, 0, 0)), full("hdlr", zeros(4), bytes(...text("vide")), zeros(12), bytes(...text("jftv"), 0)), minf);
    const tkhd = box("tkhd", bytes(0, 0, 0, 3), zeros(8), bytes(...u32(1)), zeros(4 + 4 + 8 + 8), bytes(...MATRIX, ...u32(width * 65536), ...u32(height * 65536)));
    const mvhd = full("mvhd", zeros(8), bytes(...u32(RATE)), zeros(4), bytes(0, 1, 0, 0, 1, 0), zeros(10), bytes(...MATRIX), zeros(24), bytes(...u32(2)));
    const trex = full("trex", bytes(...u32(1), ...u32(1)), zeros(12));
    const brands = [bytes(...text("iso6")), bytes(0, 0, 0, 1), bytes(...text("iso6cmfc"))];
    return join([box("ftyp", ...brands), box("moov", mvhd, box("trak", tkhd, mdia), box("mvex", trex))]);
  }

  /** The frame as MP4 wants it: lengths for start codes, without the parameters that are in the head. */
  function sample(data, video) {
    if (video === "av1") return join(C.obus(data).filter((unit) => unit.type !== 2).map((unit) => unit.whole));
    const leaveOut = video === "hevc" ? [32, 33, 34, 35] : [7, 8, 9];
    const type = video === "hevc" ? C.hevcType : C.h264Type;
    const parts = [];
    for (const unit of C.units(data)) if (leaveOut.indexOf(type(unit)) < 0) parts.push(bytes(...u32(unit.length)), unit);
    return join(parts);
  }

  /** One frame as a fragment. `start` and `duration` are in 1/90000 s. */
  function fragment(data, video, key, number, start, duration) {
    const body = sample(data, video);
    const mfhd = box("mfhd", bytes(0, 0, 0, 0, ...u32(number)));
    const tfhd = box("tfhd", bytes(0, 2, 0, 0, ...u32(1)));
    const tfdt = box("tfdt", bytes(1, 0, 0, 0, ...u64(start)));
    const size = 8 + mfhd.length + 8 + tfhd.length + tfdt.length + 32;
    // where the frame starts, how long it shows, its size and whether it is a keyframe
    const trun = box("trun", bytes(0, 0, 7, 1, ...u32(1), ...u32(size + 8), ...u32(duration), ...u32(body.length), ...u32(key ? 0x02000000 : 0x01010000)));
    return join([box("moof", mfhd, box("traf", tfhd, tfdt, trun)), box("mdat", body)]);
  }

  return { RATE, head, fragment, join };
})();

if (typeof module !== "undefined") module.exports = Mp4;
