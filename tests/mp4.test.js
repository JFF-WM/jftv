// Packs real video with mp4.js and lets ffmpeg read it: every frame must come out as it went in.
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Codecs = require("../app/js/codecs");
const Mp4 = require("../app/js/mp4");

const FORMATS = {
  h264: { codec: ["libx264", "-tune", "zerolatency", "-g", "20"], raw: "h264", name: /^avc1\.[0-9a-f]{6}$/ },
  hevc: { codec: ["libx265", "-x265-params", "bframes=0:keyint=20:log-level=none:repeat-headers=1"], raw: "hevc", name: /^hev1\.1\.6\.L\d+/ },
  av1: { codec: ["libsvtav1", "-svtav1-params", "pred-struct=1:keyint=20", "-preset", "10"], raw: "obu", name: /^av01\.0\.\d\dM\.08$/ },
};
const ffmpeg = (args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
const has = (codec) => (spawnSync("ffmpeg", ["-v", "error", "-encoders"]).stdout || "").toString().includes(` ${codec} `);

/** The access units of a stream, as jff sends them. */
function frames(file, video) {
  const packets = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_packets", "-of", "json", file])).packets;
  const data = fs.readFileSync(file);
  let at = 0;
  return packets.map((packet) => {
    const from = packet.pos === undefined ? at : Number(packet.pos);
    at = from + Number(packet.size);
    return { data: new Uint8Array(data.subarray(from, at)), key: packet.flags.includes("K") };
  });
}

for (const [video, format] of Object.entries(FORMATS)) {
  test(`${video} comes out as it went in`, { skip: !has(format.codec[0]) && `no ${format.codec[0]}` }, () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "jftv-"));
    const raw = path.join(folder, `in.${format.raw}`);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2", "-pix_fmt", "yuv420p", "-c:v", ...format.codec, raw]);
    const all = frames(raw, video);
    assert.equal(all.length, 60);
    assert.match(Codecs.codecOf(all[0].data, video), format.name);
    const parts = [Mp4.head(all[0].data, video, 640, 360)];
    all.forEach((frame, n) => parts.push(Mp4.fragment(frame.data, video, frame.key, n + 1, n * 3000, 3000)));
    const out = path.join(folder, "out.mp4");
    fs.writeFileSync(out, Mp4.join(parts));
    const sums = (file) => ffmpeg(["-i", file, "-f", "framemd5", "-"]).toString().split("\n").filter((line) => line && line[0] !== "#").map((line) => line.split(",").pop().trim());
    assert.deepEqual(sums(out), sums(raw));
    const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_packets", "-of", "json", out]));
    assert.equal(info.streams[0].width, 640);
    assert.equal(info.packets.length, 60);
    assert.equal(info.packets.filter((packet) => packet.flags.includes("K")).length, all.filter((frame) => frame.key).length);
    fs.rmSync(folder, { recursive: true });
  });
}

test("a frame without parameters makes no head", () => {
  assert.equal(Mp4.head(new Uint8Array([0, 0, 0, 1, 0x65, 1, 2, 3]), "h264", 2, 2), null);
  assert.equal(Codecs.codecOf(new Uint8Array([0, 0, 1, 0x65, 1]), "h264"), null);
});
