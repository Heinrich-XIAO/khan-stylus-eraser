// The parts of dictation (dictate.js) that don't touch the page. The sound
// check, the WAV encoder and the rules for edits come from MathTex.
const KaDictate = (() => {
  const WAV_RATE = 16000;

  // Is there a voice in it, and not only a quiet room? In blocks of 128 samples.
  function hasVoice(samples) {
    let voiced = 0, peak = 0, blocks = 0;
    for (let at = 0; at + 128 <= samples.length; at += 128, blocks++) {
      let sum = 0;
      for (let i = at; i < at + 128; i++) { sum += samples[i] ** 2; peak = Math.max(peak, Math.abs(samples[i])); }
      if (Math.sqrt(sum / 128) > 0.01) voiced++;
    }
    return blocks > 0 && voiced / blocks >= 0.03 && peak >= 0.02;
  }

  // Mono 16-bit PCM at 16 kHz. Averaging each output sample's span is a cheap low-pass.
  function encodeWav(samples, rate) {
    const ratio = rate / WAV_RATE, count = Math.floor(samples.length / ratio);
    const bytes = new Uint8Array(44 + count * 2), v = new DataView(bytes.buffer);
    const ascii = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    ascii(0, "RIFF"); v.setUint32(4, 36 + count * 2, true); ascii(8, "WAVEfmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, WAV_RATE, true); v.setUint32(28, WAV_RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ascii(36, "data"); v.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i++) {
      const from = Math.floor(i * ratio), to = Math.max(from + 1, Math.min(samples.length, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = from; j < to; j++) sum += samples[j];
      v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sum / (to - from))) * 32767), true);
    }
    return bytes;
  }

  // The server's edits of the lines as they were sent (numbered from 1), as
  // { remove: [line], replace: Map(line -> latex), add: [latex] }. A line that
  // left the scratchpad meanwhile (isThere) isn't edited.
  function plan(ops, lines, isThere) {
    const remove = new Set(), replace = new Map(), add = [];
    for (const { op, line: n, latex } of ops) {
      const line = lines[n - 1];
      if (op === "add") add.push(latex);
      else if (!line || !isThere(line)) continue;
      else if (op === "delete") remove.add(line);
      else if (latex !== line.latex) replace.set(line, latex);
    }
    for (const line of remove) replace.delete(line);
    return { remove: [...remove], replace, add };
  }

  // LaTeX as typed into a plain answer box (3/4, 1 1/2, 2pi, sqrt(3)), or null
  // if it can't be.
  function toPlain(latex) {
    const group = String.raw`\{([^{}]*)\}`;
    const whole = (s) => (/^(\w+|\d*\.\d+)$/.test(s.trim()) ? s.trim() : `(${s.trim()})`);
    let s = latex.replace(/\\left|\\right|\\[,;:! ]/g, "").replace(/\{,\}/g, ",").replace(/\\[dt]frac/g, "\\frac");
    for (let before = ""; before !== s;) {
      before = s;
      s = s.replace(new RegExp(String.raw`(\d\s*)?\\frac\s*${group}\s*${group}`), (_, n, a, b) => `${n ? `${n.trim()} ` : ""}${whole(a)}/${whole(b)}`)
        .replace(new RegExp(String.raw`\\sqrt\s*${group}`), "sqrt($1)")
        .replace(new RegExp(String.raw`\^\s*${group}`), (_, a) => `^${whole(a)}`);
    }
    const names = { pi: "pi", theta: "theta", cdot: "*", times: "*", div: "/", le: "<=", leq: "<=", ge: ">=", geq: ">=", infty: "infinity" };
    s = s.replace(/\\([a-zA-Z]+)\s*/g, (all, name) => names[name] ?? all).replace(/\\%/g, "%").trim();
    return /[\\{}]/.test(s) ? null : s;
  }

  // A glyph's outline moved by the matrix { a, b, c, d, e, f }, in M, L and Q
  // with "x y" pairs only, as the scratchpad's own strokes are (the lasso in
  // content.js counts on it).
  function outline(d, m) {
    const out = [];
    const at = (x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f].map((n) => Math.round(n * 100) / 100).join(" ");
    let x = 0, y = 0, start = [0, 0], turn = null; // turn: the last Q's control point, which T mirrors
    for (const [, cmd, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
      const n = (rest.match(/-?(\d+\.?\d*|\.\d+)/g) ?? []).map(Number), size = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, Z: 0 }[cmd];
      if (size === undefined) throw new Error(`unknown path command ${cmd}`);
      if (cmd === "Z") { [x, y] = start; out.push(`L ${at(x, y)}`); turn = null; }
      for (let i = 0; size && i + size <= n.length; i += size) {
        if (cmd === "Q" || cmd === "T") {
          turn = cmd === "Q" ? [n[i], n[i + 1]] : turn ? [2 * x - turn[0], 2 * y - turn[1]] : [x, y];
          [x, y] = n.slice(i + size - 2, i + size);
          out.push(`Q ${at(...turn)} ${at(x, y)}`);
          continue;
        }
        turn = null;
        if (cmd === "H") x = n[i]; else if (cmd === "V") y = n[i]; else [x, y] = [n[i], n[i + 1]];
        if (cmd === "M" && !i) start = [x, y];
        out.push(`${cmd === "M" && !i ? "M" : "L"} ${at(x, y)}`);
      }
    }
    return out.join(" ");
  }

  // Where a box of this size goes in area without covering any of the taken
  // boxes: at `wanted` if it can, or else the first free place below or beside
  // that, and then anywhere. With no room at all, at the bottom left. Boxes are { x, y, width, height }.
  function freeSpot({ width, height }, area, taken, wanted, gap = 10) {
    const right = area.x + area.width - width, bottom = area.y + area.height - height;
    const free = ({ x, y }) => x >= area.x && x <= right && y >= area.y && y <= bottom && !taken.some((t) =>
      x < t.x + t.width + gap && t.x < x + width + gap && y < t.y + t.height + gap && t.y < y + height + gap);
    if (wanted && free(wanted)) return wanted;
    const { x: left, y: top } = wanted ?? area;
    for (const from of [{ x: left, y: top }, { x: left, y: area.y }, area]) {
      for (let x = from.x; x <= right; x += 40) for (let y = from.y; y <= bottom; y += 8) if (free({ x, y })) return { x, y };
    }
    return { x: Math.max(area.x, Math.min(left, right)), y: Math.max(area.y, bottom) };
  }

  return { hasVoice, encodeWav, plan, toPlain, outline, freeSpot };
})();
if (typeof module !== "undefined") module.exports = KaDictate;
