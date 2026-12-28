// The network test: the same probes and numbers as jfconnect's connection test, and the speed.
const EVERY = 100; // ms between two probes
const GIVE_UP = 2000;
const STALL = 100; // a probe slower than this
const WINDOW = 600; // probes kept: 60 s

/** last, average, p95, the worst and how many were stalls. Null where there is nothing yet. */
function numbers(values, last) {
  const sorted = values.slice().sort((a, b) => a - b);
  const some = sorted.length > 0;
  return {
    last: last === undefined ? null : last,
    average: some ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    p95: some ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null,
    worst: some ? sorted[sorted.length - 1] : null,
    stalls: values.filter((value) => value > STALL).length,
  };
}

if (typeof module !== "undefined") module.exports = { numbers };

const NetworkTest = (() => {
  const COLOURS = { ping: "#4f82e3", jff: "#c98a1b", lost: "#d95050" };
  const empty = () => ({ sent: 0, pingLost: 0, jffLost: 0, drops: 0, worstPing: 0, worstJff: 0 });
  let samples = [];
  let totals = empty();
  let timer = null;
  let speed = null; // the AbortController of a speed test that runs
  let frame = 0;

  /** Both probes at once. They do not wait for the ones before, so a stall shows as several in a row. */
  async function probe() {
    if (!Pc.linked) return;
    const mine = samples;
    const sample = { ping: null, jff: null, server: null, failed: null, done: false };
    mine.push(sample);
    if (mine.length > WINDOW) mine.shift();
    const [ping, jff] = await Promise.all([Pc.ping("ping", GIVE_UP), Pc.ping("jff_ping", GIVE_UP)]);
    if (mine !== samples) return; // started again meanwhile
    sample.done = true;
    sample.ping = ping && ping.ms;
    sample.failed = (jff && jff.failed) || null;
    sample.jff = jff && !jff.failed ? jff.ms : null;
    sample.server = jff && !jff.failed ? jff.server : null;
    totals.sent++;
    if (!ping) totals.pingLost++;
    if (!jff) totals.jffLost++;
    totals.worstPing = Math.max(totals.worstPing, sample.ping || 0);
    totals.worstJff = Math.max(totals.worstJff, sample.jff || 0);
  }

  function start() {
    if (timer) return;
    timer = setInterval(probe, EVERY);
    buttons();
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    buttons();
  }

  function reset() {
    samples = [];
    totals = empty();
    draw();
  }

  // --- what it shows ------------------------------------------------------------------------------

  const text = (ms) => (ms === null || ms === undefined ? "–" : ms < 10 ? ms.toFixed(1) : String(Math.round(ms)));
  const mostOf = (sample) => Math.max(sample.ping || 0, sample.jff || 0);

  function graph() {
    const canvas = $("netgraph");
    const { width, height } = canvas;
    const pen = canvas.getContext("2d");
    const top = Math.min(1000, samples.reduce((most, sample) => Math.max(most, mostOf(sample)), 100));
    const y = (ms) => height - 3 - (Math.min(ms, top) / top) * (height - 6);
    const x = (n) => ((WINDOW - samples.length + n) * width) / (WINDOW - 1);
    pen.clearRect(0, 0, width, height);
    pen.fillStyle = COLOURS.lost;
    samples.forEach((sample, n) => {
      if (sample.done && (sample.ping === null || (sample.jff === null && !sample.failed))) pen.fillRect(x(n) - 1.5, 0, 3, height);
    });
    pen.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--border");
    pen.lineWidth = 2;
    pen.beginPath();
    pen.moveTo(0, y(STALL));
    pen.lineTo(width, y(STALL));
    pen.stroke();
    pen.lineWidth = 3;
    for (const name of ["ping", "jff"]) {
      pen.strokeStyle = COLOURS[name];
      pen.beginPath();
      let open = false;
      samples.forEach((sample, n) => {
        if (sample[name] === null) open = false;
        else if (open) pen.lineTo(x(n), y(sample[name]));
        else {
          pen.moveTo(x(n), y(sample[name]));
          open = true;
        }
      });
      pen.stroke();
    }
    $("netscale").textContent = `0 to ${Math.round(top)} ms, 60 s wide, the grey line is ${STALL} ms`;
  }

  function draw() {
    graph();
    const done = samples.filter((sample) => sample.done);
    const newest = done[done.length - 1] || {};
    const row = (name, key, colour) => {
      const found = numbers(done.map((sample) => sample[key]).filter((value) => value !== null), newest[key]);
      return make("tr", {}, make("th", { text: name, style: `color: ${colour}` }), ...[text(found.last), text(found.average), text(found.p95), text(found.worst), found.stalls].map((value) => make("td", { text: value })));
    };
    fill($("nettable"), make("tr", { class: "head" }, make("th", { text: "Last 60 s, in ms" }), ...["last", "avg", "p95", "max", ">100"].map((name) => make("td", { text: name }))), row("ping", "ping", COLOURS.ping), row("jff ping", "jff", COLOURS.jff), row("jfremote ↔ jff", "server", COLOURS.jff));
    const failed = done.filter((sample) => sample.failed).pop();
    $("nettotals").textContent = `Since the start: ${totals.sent} probes, ${totals.pingLost} pings and ${totals.jffLost} jff pings without an answer in 2 s, connection dropped ${totals.drops} times. Worst: ping ${Math.round(totals.worstPing)} ms, jff ping ${Math.round(totals.worstJff)} ms.`;
    $("neterror").textContent = !Pc.linked ? "Not connected to the PC" : failed ? `jff did not answer: ${failed.failed}` : "";
  }

  function loop(now) {
    if (!$("network").classList.contains("on")) return;
    requestAnimationFrame(loop);
    if (now - frame < 200 || !timer) return;
    frame = now;
    draw();
  }

  function buttons() {
    const [first, second] = $("netbuttons").children;
    if (!first) return;
    first.textContent = timer ? "Stop" : "Start";
    second.textContent = speed ? "Testing…" : "Test the speed";
  }

  // --- the speed ----------------------------------------------------------------------------------

  function tell(mbits, note) {
    $("netspeed").textContent = mbits === null ? "–" : mbits < 10 ? mbits.toFixed(1) : String(Math.round(mbits));
    $("netspeednote").textContent = note;
  }

  /** Takes data from the PC for 5 seconds. The first one is left out: the connection is still speeding up. */
  async function measure() {
    if (speed) return;
    const mine = new AbortController();
    speed = mine;
    buttons();
    tell(null, "Receiving from the PC…");
    try {
      const reply = await fetch(Pc.url("/api/speed?seconds=6"), { signal: mine.signal, cache: "no-store" });
      if (!reply.ok) throw new Error(reply.status === 404 ? "Update jfremote on the PC for this" : `The PC answered ${reply.status}`);
      const reader = reply.body.getReader();
      const begun = performance.now();
      let counted = 0;
      let from = 0;
      let shown = 0;
      let mbits = null;
      for (;;) {
        const { done, value } = await reader.read();
        const now = performance.now();
        if (done) break;
        if (now - begun < 1000) continue;
        if (!from) from = now; // this part came before: the next ones count
        else counted += value.length;
        if (now - shown < 250 || now - from < 250) continue;
        shown = now;
        mbits = (counted * 8) / (now - from) / 1000;
        tell(mbits, "Receiving from the PC…");
      }
      if (mbits === null) throw new Error("Nothing came from the PC");
      const wanted = Number(Settings.get("rate"));
      // the picture needs room for its peaks
      tell(mbits, mbits >= wanted * 1.5 ? `Enough for Quality at ${wanted} Mbit/s` : `Too little for Quality at ${wanted} Mbit/s: choose a lower one`);
    } catch (error) {
      if (mine.signal.aborted) return;
      tell(null, error.message);
    } finally {
      if (speed === mine) speed = null;
      buttons();
    }
  }

  // ------------------------------------------------------------------------------------------------

  function close() {
    stop();
    if (speed) speed.abort();
    speed = null;
    $("network").classList.remove("on");
    Focus.pop($("network"));
  }

  return {
    open() {
      reset();
      tell(null, "How much the network carries to this TV");
      const button = (label, click, first) => make("button", { class: "button", f: first ? "first" : true, text: label, click });
      fill($("netbuttons"), button("Stop", () => (timer ? stop() : start()), true), button("Test the speed", measure), button("Reset", reset), button("Back", close));
      $("network").classList.add("on");
      Focus.push($("network"), { back: close });
      start();
      requestAnimationFrame(loop);
    },
    close: () => $("network").classList.contains("on") && close(),
    /** The connection to the PC went away while it was measured. */
    dropped() {
      if (!timer) return;
      totals.drops++;
      draw();
    },
  };
})();
