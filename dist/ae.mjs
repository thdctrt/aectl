// Generated from src/ by pnpm build. Do not edit.

// src/util.ts
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
var Exit = class extends Error {
  code;
  constructor(code, message = "") {
    super(message);
    this.code = code;
  }
};
function die(msg) {
  throw new Exit(2, "ae: " + msg);
}
function seconds(v) {
  const n = Number(v);
  if (typeof v !== "string" || !(n > 0)) die(`--timeout must be a number of seconds, got '${v === true ? "" : v}'`);
  return n;
}
function err(msg) {
  process.stderr.write(msg.endsWith("\n") ? msg : msg + "\n");
}
function out(msg) {
  process.stdout.write(msg.endsWith("\n") ? msg : msg + "\n");
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  return {
    status: r.error ? -1 : r.status ?? -1,
    stdout: String(r.stdout ?? ""),
    stderr: String(r.stderr ?? (r.error ? r.error.message : ""))
  };
}
function runAsync(cmd, args) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
    c.on("error", () => resolve(-1));
    c.on("close", (code) => resolve(code ?? -1));
  });
}
async function pool(items, fn, limit = availableParallelism()) {
  const res = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i2 = next++;
      res[i2] = await fn(items[i2], i2);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return res;
}
var whichCache = /* @__PURE__ */ new Map();
function has(cmd) {
  if (!whichCache.has(cmd)) {
    const dirs = (process.env.PATH ?? "").split(path.delimiter);
    whichCache.set(cmd, dirs.some((d) => d && isFile(path.join(d, cmd))));
  }
  return whichCache.get(cmd);
}
function need(cmd) {
  if (!has(cmd)) die(cmd + " not found");
}
function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}
function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function exists(p) {
  return existsSync(p);
}
function abspath(p) {
  return path.isAbsolute(p) ? p : path.join(process.cwd(), p);
}
function jsstr(s2) {
  return JSON.stringify(String(s2)).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}
function basenameNoExt(p) {
  const b = path.basename(p);
  const i2 = b.lastIndexOf(".");
  return i2 > 0 ? b.slice(0, i2) : b;
}

// src/args.ts
function parseArgs(argv, cmd, values = [], flags = [], unknown) {
  const opts = {};
  const pos = [];
  for (let i2 = 0; i2 < argv.length; i2++) {
    const a = argv[i2];
    if (values.includes(a)) {
      if (i2 + 1 >= argv.length) die(`${cmd}: ${a} needs a value`);
      opts[a] = argv[++i2];
    } else if (flags.includes(a)) {
      opts[a] = true;
    } else if (a.startsWith("-") && a.length > 1) {
      if (unknown) unknown(a);
      die(`${cmd}: unknown option ${a}`);
    } else {
      pos.push(a);
    }
  }
  return { opts, pos };
}
function str(p, name, dflt = "") {
  const v = p.opts[name];
  return typeof v === "string" ? v : dflt;
}
function int(p, name, dflt) {
  const v = p.opts[name];
  if (typeof v !== "string") return dflt;
  if (!/^-?\d+$/.test(v)) die(`${name} must be a whole number, got '${v}'`);
  return parseInt(v, 10);
}

// src/audio.ts
import { spawnSync as spawnSync2 } from "node:child_process";
var SR = 22050;
var N = 1024;
var HOP = 256;
function decodeMono(file, from = 0, dur) {
  need("ffmpeg");
  const args = ["-v", "error"];
  if (from > 0) args.push("-ss", from.toFixed(3));
  args.push("-i", file);
  if (dur !== void 0) args.push("-t", dur.toFixed(3));
  args.push("-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-");
  const r = spawnSync2("ffmpeg", args, { maxBuffer: 1 << 30 });
  if (r.status !== 0) die(`ffmpeg could not decode the audio of ${file}: ${r.stderr.toString().trim()}`);
  const b = r.stdout;
  return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4));
}
var fftTables = /* @__PURE__ */ new Map();
function tables(n) {
  let t = fftTables.get(n);
  if (!t) {
    const rev = new Uint32Array(n);
    for (let i2 = 1, j = 0; i2 < n; i2++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      rev[i2] = j;
    }
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      cos[k] = Math.cos(-2 * Math.PI * k / n);
      sin[k] = Math.sin(-2 * Math.PI * k / n);
    }
    t = { rev, cos, sin };
    fftTables.set(n, t);
  }
  return t;
}
function fft(re, im) {
  const n = re.length;
  const { rev, cos, sin } = tables(n);
  for (let i2 = 1; i2 < n; i2++) {
    const j = rev[i2];
    if (i2 < j) {
      let t = re[i2];
      re[i2] = re[j];
      re[j] = t;
      t = im[i2];
      im[i2] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, stride = n / len;
    for (let i2 = 0; i2 < n; i2 += len) {
      for (let k = 0; k < half; k++) {
        const a = i2 + k, b = a + half;
        const cr = cos[k * stride], ci = sin[k * stride];
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}
function padded(input) {
  const x = new Float32Array(input.length + N);
  x.set(input, N);
  return x;
}
function novelty(x) {
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1);
  const win = new Float64Array(N);
  for (let i2 = 0; i2 < N; i2++) win[i2] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i2 / N);
  const re = new Float64Array(N), im = new Float64Array(N);
  let prev = new Float64Array(N / 2), cur = new Float64Array(N / 2);
  const flux = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    for (let i2 = 0; i2 < N; i2++) {
      re[i2] = x[f * HOP + i2] * win[i2];
      im[i2] = 0;
    }
    fft(re, im);
    let s2 = 0;
    for (let k = 0; k < N / 2; k++) {
      cur[k] = Math.log1p(100 * Math.sqrt(re[k] * re[k] + im[k] * im[k]));
      if (f > 0 && cur[k] > prev[k]) s2 += cur[k] - prev[k];
    }
    flux[f] = s2;
    [prev, cur] = [cur, prev];
  }
  const w = Math.round(0.25 * SR / HOP);
  const nov = new Float64Array(frames);
  let acc = 0, lo = 0, hi = -1;
  for (let f = 0; f < frames; f++) {
    while (hi < Math.min(frames - 1, f + w)) acc += flux[++hi];
    while (lo < f - w) acc -= flux[lo++];
    nov[f] = Math.max(0, flux[f] - acc / (hi - lo + 1));
  }
  return nov;
}
function noveltyOf(input) {
  return novelty(padded(input));
}
function onsets(input, o = {}, nov = noveltyOf(input)) {
  const x = padded(input);
  const frames = nov.length;
  if (frames < 3) return [];
  let max = 0;
  for (const v of nov) max = Math.max(max, v);
  if (max <= 0) return [];
  const gap = Math.max(1, Math.round((o.minGap ?? 0.1) * SR / HOP));
  const th = (o.threshold ?? 0.15) * max;
  const out2 = [];
  for (let f = 1; f < frames; f++) {
    if (nov[f] < th) continue;
    let peak = true;
    for (let g = Math.max(0, f - gap); g <= Math.min(frames - 1, f + gap) && peak; g++) {
      if (nov[g] > nov[f] || nov[g] === nov[f] && g < f) peak = false;
    }
    if (peak) out2.push({ t: Math.max(0, attack(x, f) - N) / SR, strength: nov[f] / max });
  }
  return out2;
}
function attack(x, f) {
  const B2 = 64, start = Math.max(B2, f * HOP), end = Math.min(x.length - B2, f * HOP + N + HOP);
  const e = (i2) => {
    let s2 = 1e-9;
    for (let j = i2; j < i2 + B2; j++) s2 += x[j] * x[j];
    return Math.log(s2);
  };
  let best = start, bestRise = -Infinity, prev = e(start - B2);
  for (let i2 = start; i2 <= end; i2 += B2 / 2) {
    const cur = e(i2);
    if (cur - prev > bestRise) {
      bestRise = cur - prev;
      best = i2;
    }
    prev = e(i2 - B2 / 2);
  }
  return best;
}
function loudness(x, step) {
  const n = Math.max(1, Math.round(step * SR));
  const out2 = [];
  for (let i2 = 0; i2 + n <= x.length || i2 === 0 && x.length; i2 += n) {
    let s2 = 0;
    const end = Math.min(x.length, i2 + n);
    for (let j = i2; j < end; j++) s2 += x[j] * x[j];
    out2.push(10 * Math.log10(s2 / Math.max(1, end - i2) + 1e-12));
  }
  return out2;
}
function tempo(input, raw = noveltyOf(input)) {
  const nov = new Float64Array(raw.length);
  for (let i2 = 0; i2 < raw.length; i2++) {
    let s2 = 0;
    for (let k = -4; k <= 4; k++) s2 += (raw[i2 + k] ?? 0) * (5 - Math.abs(k));
    nov[i2] = s2 / 25;
  }
  const step = HOP / SR;
  const minLag = Math.floor(60 / 200 / step);
  const maxLag = Math.ceil(60 / 60 / step);
  if (nov.length < maxLag * 2.2) return NaN;
  let mean = 0;
  for (const v of nov) mean += v;
  mean /= nov.length;
  const ac = new Float64Array(maxLag + 2);
  for (let lag2 = minLag - 1; lag2 <= maxLag + 1; lag2++) {
    let s2 = 0;
    for (let i2 = 0; i2 + lag2 < nov.length; i2++) s2 += (nov[i2] - mean) * (nov[i2 + lag2] - mean);
    ac[lag2] = s2 / (nov.length - lag2);
  }
  let best = -Infinity;
  let bestLag = 0;
  for (let lag2 = minLag; lag2 <= maxLag; lag2++) {
    const bpm = 60 / (lag2 * step);
    const v = ac[lag2] * (bpm >= 80 && bpm <= 160 ? 1 : 0.85);
    if (v > best) {
      best = v;
      bestLag = lag2;
    }
  }
  if (!bestLag || best <= 0) return NaN;
  const a = ac[bestLag - 1];
  const b = ac[bestLag];
  const c = ac[bestLag + 1];
  const d = a - 2 * b + c;
  const lag = bestLag + (d < 0 ? 0.5 * (a - c) / d : 0);
  return Math.round(600 / (lag * step)) / 10;
}

// src/runner.ts
import { spawn as spawn2 } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync as readFileSync2, readSync, renameSync, rmSync, statSync as statSync2, writeFileSync as writeFileSync2 } from "node:fs";
import path4 from "node:path";

// src/env.ts
import { readdirSync } from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
var TOOLS = path2.dirname(path2.dirname(fileURLToPath(import.meta.url)));
var LIB = path2.join(TOOLS, "lib.jsx");
var WORK = path2.join((process.env.AE_TMP || process.env.TMPDIR || "/tmp").replace(/\/+$/, "") || "/", "ae-tools");
var RUN_TIMEOUT = num(process.env.AE_TIMEOUT, 300);
var SNAP_TIMEOUT = num(process.env.AE_SNAP_TIMEOUT, 60);
var DEBUG = !!process.env.AE_DEBUG;
function num(v, dflt) {
  const n = Number(v);
  return v && isFinite(n) && n > 0 ? n : dflt;
}
var app;
function aeApp() {
  if (app === void 0) app = process.env.AE_APP || detectApp() || "Adobe After Effects 2026";
  return app;
}
function detectApp() {
  const ps = run("ps", ["-axo", "comm="]);
  const line = ps.stdout.split("\n").find((l) => l.endsWith("/Contents/MacOS/After Effects"));
  if (line) return path2.basename(line.slice(0, line.indexOf(".app/Contents/MacOS/")));
  const found = [];
  let dirs = [];
  try {
    dirs = readdirSync("/Applications").filter((d) => d.startsWith("Adobe After Effects"));
  } catch {
  }
  for (const d of dirs) {
    let apps = [];
    try {
      apps = readdirSync(path2.join("/Applications", d));
    } catch {
      continue;
    }
    for (const a of apps) {
      if (a.startsWith("Adobe After Effects") && a.endsWith(".app") && !a.includes("Render Engine")) found.push(a.slice(0, -4));
    }
  }
  return found.sort().pop() ?? "";
}
var font;
function labelFont() {
  if (font === void 0) {
    font = ["/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc", "/Library/Fonts/Arial.ttf"].find(isFile) ?? "";
  }
  return font;
}

// node_modules/.pnpm/acorn@8.19.0/node_modules/acorn/dist/acorn.mjs
var astralIdentifierCodes = [509, 0, 227, 0, 150, 4, 294, 9, 1368, 2, 2, 1, 6, 3, 41, 2, 5, 0, 166, 1, 574, 3, 9, 9, 7, 9, 32, 4, 318, 1, 31, 4, 33, 15, 71, 10, 50, 3, 123, 2, 54, 14, 32, 10, 3, 1, 11, 3, 46, 10, 8, 0, 46, 9, 7, 2, 37, 13, 2, 9, 6, 1, 45, 0, 13, 2, 49, 13, 9, 3, 2, 11, 83, 11, 7, 0, 3, 0, 158, 11, 6, 9, 7, 3, 56, 1, 2, 6, 3, 1, 3, 2, 10, 0, 11, 1, 3, 6, 4, 4, 68, 8, 2, 0, 3, 0, 2, 3, 2, 4, 2, 0, 15, 1, 83, 17, 10, 9, 5, 0, 82, 19, 13, 9, 214, 6, 3, 8, 28, 1, 83, 16, 16, 9, 82, 12, 9, 9, 7, 19, 58, 14, 5, 9, 243, 14, 166, 9, 71, 5, 2, 1, 3, 3, 2, 0, 2, 1, 13, 9, 120, 6, 3, 6, 4, 0, 29, 9, 41, 6, 2, 3, 9, 0, 10, 10, 47, 15, 199, 7, 137, 9, 54, 7, 2, 7, 17, 9, 57, 21, 2, 13, 123, 5, 4, 0, 2, 1, 2, 6, 2, 0, 9, 9, 49, 4, 2, 1, 2, 4, 9, 9, 55, 9, 7, 0, 259, 3, 10, 1, 2, 0, 49, 6, 4, 4, 14, 10, 5350, 0, 7, 14, 11465, 27, 2343, 9, 87, 9, 39, 4, 60, 6, 26, 9, 535, 9, 470, 0, 2, 54, 8, 3, 82, 0, 12, 1, 19628, 1, 4178, 9, 519, 45, 3, 22, 481, 1, 61, 4, 4, 5, 9, 7, 3, 6, 31, 3, 149, 2, 12, 2, 9, 1, 3, 0, 33, 1, 1357, 49, 513, 54, 5, 49, 9, 0, 15, 0, 23, 4, 2, 14, 1361, 6, 2, 16, 3, 6, 2, 1, 2, 4, 101, 0, 161, 6, 10, 9, 357, 0, 62, 13, 499, 13, 245, 1, 2, 9, 233, 0, 3, 0, 8, 1, 6, 0, 475, 6, 110, 6, 6, 9, 4759, 9, 787719, 239];
var astralIdentifierStartCodes = [0, 11, 2, 25, 2, 18, 2, 1, 2, 14, 3, 13, 35, 122, 70, 52, 268, 28, 4, 48, 48, 31, 14, 29, 6, 37, 11, 29, 3, 35, 5, 7, 2, 4, 43, 157, 19, 35, 5, 35, 5, 39, 9, 51, 13, 10, 2, 14, 2, 6, 2, 1, 2, 10, 2, 14, 2, 6, 2, 1, 4, 51, 13, 310, 10, 21, 11, 7, 25, 5, 2, 41, 2, 13, 65, 5, 3, 0, 2, 43, 2, 1, 4, 0, 3, 22, 11, 22, 10, 30, 66, 18, 2, 1, 11, 21, 11, 25, 7, 25, 39, 55, 7, 1, 65, 0, 16, 3, 2, 2, 2, 28, 43, 28, 4, 28, 36, 7, 2, 27, 28, 53, 11, 21, 11, 18, 14, 17, 111, 72, 56, 50, 14, 50, 14, 35, 39, 27, 10, 22, 251, 41, 7, 1, 17, 5, 18, 21, 18, 28, 11, 0, 9, 21, 43, 17, 47, 20, 28, 22, 13, 52, 58, 1, 3, 0, 14, 44, 33, 24, 27, 35, 30, 0, 3, 0, 9, 34, 4, 0, 13, 47, 15, 3, 22, 0, 2, 0, 36, 17, 2, 24, 20, 1, 64, 6, 2, 0, 2, 3, 2, 14, 2, 9, 8, 46, 39, 7, 3, 1, 3, 21, 2, 6, 2, 1, 2, 4, 4, 0, 19, 0, 13, 4, 31, 9, 2, 0, 3, 0, 2, 37, 2, 0, 26, 0, 2, 0, 45, 52, 19, 3, 21, 2, 31, 47, 21, 1, 2, 0, 185, 46, 42, 3, 37, 47, 21, 0, 60, 42, 14, 0, 72, 26, 38, 6, 186, 43, 117, 63, 32, 7, 3, 0, 3, 7, 2, 1, 2, 23, 16, 0, 2, 0, 95, 7, 3, 38, 17, 0, 2, 0, 29, 0, 11, 39, 8, 0, 22, 0, 12, 45, 20, 0, 19, 72, 18, 0, 182, 32, 32, 8, 2, 36, 18, 0, 50, 29, 113, 6, 2, 1, 2, 37, 22, 0, 26, 5, 2, 1, 2, 31, 15, 0, 24, 43, 22, 0, 239, 18, 16, 0, 2, 12, 2, 33, 125, 0, 80, 921, 103, 111, 6, 206, 13, 310, 2314, 96, 16, 1071, 18, 5, 26, 3994, 6, 582, 6842, 29, 1763, 568, 8, 30, 18, 78, 18, 29, 19, 47, 17, 3, 32, 20, 6, 18, 433, 44, 212, 63, 33, 24, 3, 24, 45, 74, 6, 0, 67, 12, 65, 1, 2, 0, 15, 4, 10, 7386, 37, 33, 96, 114, 14, 913, 15, 50, 7710, 3, 2, 6, 2, 1, 2, 296, 10, 0, 30, 2, 3, 0, 15, 4, 8, 395, 2309, 106, 6, 12, 4, 8, 8, 9, 5991, 84, 2, 70, 2, 1, 3, 0, 3, 1, 3, 3, 2, 11, 2, 0, 2, 6, 2, 64, 2, 3, 3, 7, 2, 6, 2, 27, 2, 3, 2, 4, 2, 0, 4, 6, 2, 340, 2, 24, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 7, 1845, 129, 15, 6, 55, 50, 49, 61, 147, 44, 11, 6, 17, 0, 322, 29, 19, 43, 485, 27, 229, 29, 3, 0, 208, 30, 2, 2, 2, 1, 2, 6, 3, 4, 10, 1, 225, 6, 2, 3, 2, 1, 2, 14, 2, 196, 60, 67, 8, 0, 1205, 3, 2, 26, 2, 1, 2, 0, 3, 0, 2, 9, 2, 3, 2, 0, 2, 0, 7, 0, 5, 0, 2, 0, 2, 0, 2, 2, 2, 1, 2, 0, 3, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 1, 2, 0, 3, 3, 2, 6, 2, 3, 2, 3, 2, 0, 2, 9, 2, 16, 6, 2, 2, 4, 2, 16, 4421, 42719, 33, 4382, 2, 5773, 3, 7472, 16, 621, 2467, 541, 1507, 4938, 6, 8489, 39815, 11327];
var nonASCIIidentifierChars = "\u200C\u200D\xB7\u0300-\u036F\u0387\u0483-\u0487\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7-\u05C9\u0610-\u061A\u064B-\u0669\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED\u06F0-\u06F9\u0711\u0730-\u074A\u07A6-\u07B0\u07C0-\u07C9\u07EB-\u07F3\u07FD\u0816-\u0819\u081B-\u0823\u0825-\u0827\u0829-\u082D\u0859-\u085B\u0897-\u089F\u08CA-\u08E1\u08E3-\u0903\u093A-\u093C\u093E-\u094F\u0951-\u0957\u0962\u0963\u0966-\u096F\u0981-\u0983\u09BC\u09BE-\u09C4\u09C7\u09C8\u09CB-\u09CD\u09D7\u09E2\u09E3\u09E6-\u09EF\u09FE\u0A01-\u0A03\u0A3C\u0A3E-\u0A42\u0A47\u0A48\u0A4B-\u0A4D\u0A51\u0A66-\u0A71\u0A75\u0A81-\u0A83\u0ABC\u0ABE-\u0AC5\u0AC7-\u0AC9\u0ACB-\u0ACD\u0AE2\u0AE3\u0AE6-\u0AEF\u0AFA-\u0AFF\u0B01-\u0B03\u0B3C\u0B3E-\u0B44\u0B47\u0B48\u0B4B-\u0B4D\u0B53-\u0B57\u0B62\u0B63\u0B66-\u0B6F\u0B82\u0BBE-\u0BC2\u0BC6-\u0BC8\u0BCA-\u0BCD\u0BD7\u0BE6-\u0BEF\u0C00-\u0C04\u0C3C\u0C3E-\u0C44\u0C46-\u0C48\u0C4A-\u0C4D\u0C55\u0C56\u0C62\u0C63\u0C66-\u0C6F\u0C81-\u0C83\u0CBC\u0CBE-\u0CC4\u0CC6-\u0CC8\u0CCA-\u0CCD\u0CD5\u0CD6\u0CE2\u0CE3\u0CE6-\u0CEF\u0CF3\u0D00-\u0D03\u0D3B\u0D3C\u0D3E-\u0D44\u0D46-\u0D48\u0D4A-\u0D4D\u0D57\u0D62\u0D63\u0D66-\u0D6F\u0D81-\u0D83\u0DCA\u0DCF-\u0DD4\u0DD6\u0DD8-\u0DDF\u0DE6-\u0DEF\u0DF2\u0DF3\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\u0E50-\u0E59\u0EB1\u0EB4-\u0EBC\u0EC8-\u0ECE\u0ED0-\u0ED9\u0F18\u0F19\u0F20-\u0F29\u0F35\u0F37\u0F39\u0F3E\u0F3F\u0F71-\u0F84\u0F86\u0F87\u0F8D-\u0F97\u0F99-\u0FBC\u0FC6\u102B-\u103E\u1040-\u1049\u1056-\u1059\u105E-\u1060\u1062-\u1064\u1067-\u106D\u1071-\u1074\u1082-\u108D\u108F-\u109D\u135D-\u135F\u1369-\u1371\u1712-\u1715\u1732-\u1734\u1752\u1753\u1772\u1773\u17B4-\u17D3\u17DD\u17E0-\u17E9\u180B-\u180D\u180F-\u1819\u18A9\u1920-\u192B\u1930-\u193B\u1946-\u194F\u19D0-\u19DA\u1A17-\u1A1B\u1A55-\u1A5E\u1A60-\u1A7C\u1A7F-\u1A89\u1A90-\u1A99\u1AB0-\u1ABD\u1ABF-\u1AF0\u1B00-\u1B04\u1B34-\u1B44\u1B50-\u1B59\u1B6B-\u1B73\u1B80-\u1B82\u1BA1-\u1BAD\u1BB0-\u1BB9\u1BE6-\u1BF3\u1C24-\u1C37\u1C40-\u1C49\u1C50-\u1C59\u1CD0-\u1CD2\u1CD4-\u1CE8\u1CED\u1CF4\u1CF7-\u1CF9\u1DC0-\u1DFF\u200C\u200D\u203F\u2040\u2054\u20D0-\u20DC\u20E1\u20E5-\u20F0\u2CEF-\u2CF1\u2D7F\u2DE0-\u2DFF\u302A-\u302F\u3099\u309A\u30FB\uA620-\uA629\uA66F\uA674-\uA67D\uA69E\uA69F\uA6F0\uA6F1\uA802\uA806\uA80B\uA823-\uA827\uA82C\uA880\uA881\uA8B4-\uA8C5\uA8D0-\uA8D9\uA8E0-\uA8F1\uA8FF-\uA909\uA926-\uA92D\uA947-\uA953\uA980-\uA983\uA9B3-\uA9C0\uA9D0-\uA9D9\uA9E5\uA9F0-\uA9F9\uAA29-\uAA36\uAA43\uAA4C\uAA4D\uAA50-\uAA59\uAA7B-\uAA7D\uAAB0\uAAB2-\uAAB4\uAAB7\uAAB8\uAABE\uAABF\uAAC1\uAAEB-\uAAEF\uAAF5\uAAF6\uABE3-\uABEA\uABEC\uABED\uABF0-\uABF9\uFB1E\uFE00-\uFE0F\uFE20-\uFE2F\uFE33\uFE34\uFE4D-\uFE4F\uFF10-\uFF19\uFF3F\uFF65";
var nonASCIIidentifierStartChars = "\xAA\xB5\xBA\xC0-\xD6\xD8-\xF6\xF8-\u02C1\u02C6-\u02D1\u02E0-\u02E4\u02EC\u02EE\u0370-\u0374\u0376\u0377\u037A-\u037D\u037F\u0386\u0388-\u038A\u038C\u038E-\u03A1\u03A3-\u03F5\u03F7-\u0481\u048A-\u052F\u0531-\u0556\u0558\u0559\u0560-\u0588\u058B\u058C\u05D0-\u05EA\u05EF-\u05F2\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u06E5\u06E6\u06EE\u06EF\u06FA-\u06FC\u06FF\u0710\u0712-\u072F\u074D-\u07A5\u07B1\u07CA-\u07EA\u07F4\u07F5\u07FA\u0800-\u0815\u081A\u0824\u0828\u0840-\u0858\u0860-\u086A\u0870-\u0887\u0889-\u088F\u08A0-\u08C9\u0904-\u0939\u093D\u0950\u0958-\u0961\u0971-\u0980\u0985-\u098C\u098F\u0990\u0993-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09BD\u09CE\u09DC\u09DD\u09DF-\u09E1\u09F0\u09F1\u09FC\u0A05-\u0A0A\u0A0F\u0A10\u0A13-\u0A28\u0A2A-\u0A30\u0A32\u0A33\u0A35\u0A36\u0A38\u0A39\u0A59-\u0A5C\u0A5E\u0A72-\u0A74\u0A85-\u0A8D\u0A8F-\u0A91\u0A93-\u0AA8\u0AAA-\u0AB0\u0AB2\u0AB3\u0AB5-\u0AB9\u0ABD\u0AD0\u0AE0\u0AE1\u0AF9\u0B05-\u0B0C\u0B0F\u0B10\u0B13-\u0B28\u0B2A-\u0B30\u0B32\u0B33\u0B35-\u0B39\u0B3D\u0B5C\u0B5D\u0B5F-\u0B61\u0B71\u0B83\u0B85-\u0B8A\u0B8E-\u0B90\u0B92-\u0B95\u0B99\u0B9A\u0B9C\u0B9E\u0B9F\u0BA3\u0BA4\u0BA8-\u0BAA\u0BAE-\u0BB9\u0BD0\u0C05-\u0C0C\u0C0E-\u0C10\u0C12-\u0C28\u0C2A-\u0C39\u0C3D\u0C58-\u0C5A\u0C5C\u0C5D\u0C60\u0C61\u0C80\u0C85-\u0C8C\u0C8E-\u0C90\u0C92-\u0CA8\u0CAA-\u0CB3\u0CB5-\u0CB9\u0CBD\u0CDC-\u0CDE\u0CE0\u0CE1\u0CF1\u0CF2\u0D04-\u0D0C\u0D0E-\u0D10\u0D12-\u0D3A\u0D3D\u0D4E\u0D54-\u0D56\u0D5F-\u0D61\u0D7A-\u0D7F\u0D85-\u0D96\u0D9A-\u0DB1\u0DB3-\u0DBB\u0DBD\u0DC0-\u0DC6\u0E01-\u0E30\u0E32\u0E33\u0E40-\u0E46\u0E81\u0E82\u0E84\u0E86-\u0E8A\u0E8C-\u0EA3\u0EA5\u0EA7-\u0EB0\u0EB2\u0EB3\u0EBD\u0EC0-\u0EC4\u0EC6\u0EDC-\u0EDF\u0F00\u0F40-\u0F47\u0F49-\u0F6C\u0F88-\u0F8C\u1000-\u102A\u103F\u1050-\u1055\u105A-\u105D\u1061\u1065\u1066\u106E-\u1070\u1075-\u1081\u108E\u10A0-\u10C5\u10C7\u10CD\u10D0-\u10FA\u10FC-\u1248\u124A-\u124D\u1250-\u1256\u1258\u125A-\u125D\u1260-\u1288\u128A-\u128D\u1290-\u12B0\u12B2-\u12B5\u12B8-\u12BE\u12C0\u12C2-\u12C5\u12C8-\u12D6\u12D8-\u1310\u1312-\u1315\u1318-\u135A\u1380-\u138F\u13A0-\u13F5\u13F8-\u13FD\u1401-\u166C\u166F-\u167F\u1681-\u169A\u16A0-\u16EA\u16EE-\u16F8\u1700-\u1711\u171F-\u1731\u1740-\u1751\u1760-\u176C\u176E-\u1770\u1780-\u17B3\u17D7\u17DC\u1820-\u1878\u1880-\u18A8\u18AA\u18B0-\u18F5\u1900-\u191E\u1950-\u196D\u1970-\u1974\u1980-\u19AB\u19B0-\u19C9\u1A00-\u1A16\u1A20-\u1A54\u1AA7\u1B05-\u1B33\u1B45-\u1B4C\u1B83-\u1BA0\u1BAE\u1BAF\u1BBA-\u1BE5\u1C00-\u1C23\u1C4D-\u1C4F\u1C5A-\u1C7D\u1C80-\u1C8A\u1C90-\u1CBA\u1CBD-\u1CBF\u1CE9-\u1CEC\u1CEE-\u1CF3\u1CF5\u1CF6\u1CFA\u1D00-\u1DBF\u1E00-\u1F15\u1F18-\u1F1D\u1F20-\u1F45\u1F48-\u1F4D\u1F50-\u1F57\u1F59\u1F5B\u1F5D\u1F5F-\u1F7D\u1F80-\u1FB4\u1FB6-\u1FBC\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FCC\u1FD0-\u1FD3\u1FD6-\u1FDB\u1FE0-\u1FEC\u1FF2-\u1FF4\u1FF6-\u1FFC\u2071\u207F\u208F-\u209F\u2102\u2107\u210A-\u2113\u2115\u2118-\u211D\u2124\u2126\u2128\u212A-\u2139\u213C-\u213F\u2145-\u2149\u214E\u2160-\u2188\u2C00-\u2CE4\u2CEB-\u2CEE\u2CF2\u2CF3\u2D00-\u2D25\u2D27\u2D2D\u2D30-\u2D67\u2D6F\u2D80-\u2D96\u2DA0-\u2DA6\u2DA8-\u2DAE\u2DB0-\u2DB6\u2DB8-\u2DBE\u2DC0-\u2DC6\u2DC8-\u2DCE\u2DD0-\u2DD6\u2DD8-\u2DDE\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303C\u3041-\u3096\u309B-\u309F\u30A1-\u30FA\u30FC-\u30FF\u3105-\u312F\u3131-\u318E\u31A0-\u31BF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\uA48C\uA4D0-\uA4FD\uA500-\uA60C\uA610-\uA61F\uA62A\uA62B\uA640-\uA66E\uA67F-\uA69D\uA6A0-\uA6EF\uA717-\uA71F\uA722-\uA788\uA78B-\uA7DD\uA7E2\uA7F1-\uA801\uA803-\uA805\uA807-\uA80A\uA80C-\uA822\uA840-\uA873\uA882-\uA8B3\uA8F2-\uA8F7\uA8FB\uA8FD\uA8FE\uA90A-\uA925\uA930-\uA946\uA960-\uA97C\uA984-\uA9B2\uA9CF\uA9E0-\uA9E4\uA9E6-\uA9EF\uA9FA-\uA9FE\uAA00-\uAA28\uAA40-\uAA42\uAA44-\uAA4B\uAA60-\uAA76\uAA7A\uAA7E-\uAAAF\uAAB1\uAAB5\uAAB6\uAAB9-\uAABD\uAAC0\uAAC2\uAADB-\uAADD\uAAE0-\uAAEA\uAAF2-\uAAF4\uAB01-\uAB06\uAB09-\uAB0E\uAB11-\uAB16\uAB20-\uAB26\uAB28-\uAB2E\uAB30-\uAB5A\uAB5C-\uAB69\uAB6C\uAB6D\uAB70-\uABE2\uAC00-\uD7A3\uD7B0-\uD7C6\uD7CB-\uD7FB\uF900-\uFA6D\uFA70-\uFAD9\uFB00-\uFB06\uFB13-\uFB17\uFB1D\uFB1F-\uFB28\uFB2A-\uFB36\uFB38-\uFB3C\uFB3E\uFB40\uFB41\uFB43\uFB44\uFB46-\uFBB1\uFBD3-\uFD3D\uFD50-\uFD8F\uFD92-\uFDC7\uFDF0-\uFDFB\uFE70-\uFE74\uFE76-\uFEFC\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFFBE\uFFC2-\uFFC7\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC";
var reservedWords = {
  3: "abstract boolean byte char class double enum export extends final float goto implements import int interface long native package private protected public short static super synchronized throws transient volatile",
  5: "class enum extends super const export import",
  6: "enum",
  strict: "implements interface let package private protected public static yield",
  strictBind: "eval arguments"
};
var ecma5AndLessKeywords = "break case catch continue debugger default do else finally for function if return switch throw try var while with null true false instanceof typeof void delete new in this";
var keywords$1 = {
  5: ecma5AndLessKeywords,
  "5module": ecma5AndLessKeywords + " export import",
  6: ecma5AndLessKeywords + " const class extends export import super"
};
var keywordRelationalOperator = /^in(stanceof)?$/;
var nonASCIIidentifierStart = new RegExp("[" + nonASCIIidentifierStartChars + "]");
var nonASCIIidentifier = new RegExp("[" + nonASCIIidentifierStartChars + nonASCIIidentifierChars + "]");
function isInAstralSet(code, set) {
  var pos = 65536;
  for (var i2 = 0; i2 < set.length; i2 += 2) {
    pos += set[i2];
    if (pos > code) {
      return false;
    }
    pos += set[i2 + 1];
    if (pos >= code) {
      return true;
    }
  }
  return false;
}
function isIdentifierStart(code, astral) {
  if (code < 65) {
    return code === 36;
  }
  if (code < 91) {
    return true;
  }
  if (code < 97) {
    return code === 95;
  }
  if (code < 123) {
    return true;
  }
  if (code <= 65535) {
    return code >= 170 && nonASCIIidentifierStart.test(String.fromCharCode(code));
  }
  if (astral === false) {
    return false;
  }
  return isInAstralSet(code, astralIdentifierStartCodes);
}
function isIdentifierChar(code, astral) {
  if (code < 48) {
    return code === 36;
  }
  if (code < 58) {
    return true;
  }
  if (code < 65) {
    return false;
  }
  if (code < 91) {
    return true;
  }
  if (code < 97) {
    return code === 95;
  }
  if (code < 123) {
    return true;
  }
  if (code <= 65535) {
    return code >= 170 && nonASCIIidentifier.test(String.fromCharCode(code));
  }
  if (astral === false) {
    return false;
  }
  return isInAstralSet(code, astralIdentifierStartCodes) || isInAstralSet(code, astralIdentifierCodes);
}
var TokenType = function TokenType2(label, conf) {
  if (conf === void 0) conf = {};
  this.label = label;
  this.keyword = conf.keyword;
  this.beforeExpr = !!conf.beforeExpr;
  this.startsExpr = !!conf.startsExpr;
  this.isLoop = !!conf.isLoop;
  this.isAssign = !!conf.isAssign;
  this.prefix = !!conf.prefix;
  this.postfix = !!conf.postfix;
  this.binop = conf.binop || null;
  this.updateContext = null;
};
function binop(name, prec) {
  return new TokenType(name, { beforeExpr: true, binop: prec });
}
var beforeExpr = { beforeExpr: true };
var startsExpr = { startsExpr: true };
var keywords = {};
function kw(name, options) {
  if (options === void 0) options = {};
  options.keyword = name;
  return keywords[name] = new TokenType(name, options);
}
var types$1 = {
  num: new TokenType("num", startsExpr),
  regexp: new TokenType("regexp", startsExpr),
  string: new TokenType("string", startsExpr),
  name: new TokenType("name", startsExpr),
  privateId: new TokenType("privateId", startsExpr),
  eof: new TokenType("eof"),
  // Punctuation token types.
  bracketL: new TokenType("[", { beforeExpr: true, startsExpr: true }),
  bracketR: new TokenType("]"),
  braceL: new TokenType("{", { beforeExpr: true, startsExpr: true }),
  braceR: new TokenType("}"),
  parenL: new TokenType("(", { beforeExpr: true, startsExpr: true }),
  parenR: new TokenType(")"),
  comma: new TokenType(",", beforeExpr),
  semi: new TokenType(";", beforeExpr),
  colon: new TokenType(":", beforeExpr),
  dot: new TokenType("."),
  question: new TokenType("?", beforeExpr),
  questionDot: new TokenType("?."),
  arrow: new TokenType("=>", beforeExpr),
  template: new TokenType("template"),
  invalidTemplate: new TokenType("invalidTemplate"),
  ellipsis: new TokenType("...", beforeExpr),
  backQuote: new TokenType("`", startsExpr),
  dollarBraceL: new TokenType("${", { beforeExpr: true, startsExpr: true }),
  // Operators. These carry several kinds of properties to help the
  // parser use them properly (the presence of these properties is
  // what categorizes them as operators).
  //
  // `binop`, when present, specifies that this operator is a binary
  // operator, and will refer to its precedence.
  //
  // `prefix` and `postfix` mark the operator as a prefix or postfix
  // unary operator.
  //
  // `isAssign` marks all of `=`, `+=`, `-=` etcetera, which act as
  // binary operators with a very low precedence, that should result
  // in AssignmentExpression nodes.
  eq: new TokenType("=", { beforeExpr: true, isAssign: true }),
  assign: new TokenType("_=", { beforeExpr: true, isAssign: true }),
  incDec: new TokenType("++/--", { prefix: true, postfix: true, startsExpr: true }),
  prefix: new TokenType("!/~", { beforeExpr: true, prefix: true, startsExpr: true }),
  logicalOR: binop("||", 1),
  logicalAND: binop("&&", 2),
  bitwiseOR: binop("|", 3),
  bitwiseXOR: binop("^", 4),
  bitwiseAND: binop("&", 5),
  equality: binop("==/!=/===/!==", 6),
  relational: binop("</>/<=/>=", 7),
  bitShift: binop("<</>>/>>>", 8),
  plusMin: new TokenType("+/-", { beforeExpr: true, binop: 9, prefix: true, startsExpr: true }),
  modulo: binop("%", 10),
  star: binop("*", 10),
  slash: binop("/", 10),
  starstar: new TokenType("**", { beforeExpr: true }),
  coalesce: binop("??", 1),
  // Keyword token types.
  _break: kw("break"),
  _case: kw("case", beforeExpr),
  _catch: kw("catch"),
  _continue: kw("continue"),
  _debugger: kw("debugger"),
  _default: kw("default", beforeExpr),
  _do: kw("do", { isLoop: true, beforeExpr: true }),
  _else: kw("else", beforeExpr),
  _finally: kw("finally"),
  _for: kw("for", { isLoop: true }),
  _function: kw("function", startsExpr),
  _if: kw("if"),
  _return: kw("return", beforeExpr),
  _switch: kw("switch"),
  _throw: kw("throw", beforeExpr),
  _try: kw("try"),
  _var: kw("var"),
  _const: kw("const"),
  _while: kw("while", { isLoop: true }),
  _with: kw("with"),
  _new: kw("new", { beforeExpr: true, startsExpr: true }),
  _this: kw("this", startsExpr),
  _super: kw("super", startsExpr),
  _class: kw("class", startsExpr),
  _extends: kw("extends", beforeExpr),
  _export: kw("export"),
  _import: kw("import", startsExpr),
  _null: kw("null", startsExpr),
  _true: kw("true", startsExpr),
  _false: kw("false", startsExpr),
  _in: kw("in", { beforeExpr: true, binop: 7 }),
  _instanceof: kw("instanceof", { beforeExpr: true, binop: 7 }),
  _typeof: kw("typeof", { beforeExpr: true, prefix: true, startsExpr: true }),
  _void: kw("void", { beforeExpr: true, prefix: true, startsExpr: true }),
  _delete: kw("delete", { beforeExpr: true, prefix: true, startsExpr: true })
};
var lineBreak = /\r\n?|\n|\u2028|\u2029/;
var lineBreakG = new RegExp(lineBreak.source, "g");
function isNewLine(code) {
  return code === 10 || code === 13 || code === 8232 || code === 8233;
}
function nextLineBreak(code, from, end) {
  if (end === void 0) end = code.length;
  for (var i2 = from; i2 < end; i2++) {
    var next = code.charCodeAt(i2);
    if (isNewLine(next)) {
      return i2 < end - 1 && next === 13 && code.charCodeAt(i2 + 1) === 10 ? i2 + 2 : i2 + 1;
    }
  }
  return -1;
}
var nonASCIIwhitespace = /[\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/;
var skipWhiteSpace = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/g;
var ref = Object.prototype;
var hasOwnProperty = ref.hasOwnProperty;
var toString = ref.toString;
var hasOwn = Object.hasOwn || (function(obj, propName) {
  return hasOwnProperty.call(obj, propName);
});
var isArray = Array.isArray || (function(obj) {
  return toString.call(obj) === "[object Array]";
});
var regexpCache = /* @__PURE__ */ Object.create(null);
function wordsRegexp(words) {
  return regexpCache[words] || (regexpCache[words] = new RegExp("^(?:" + words.replace(/ /g, "|") + ")$"));
}
function codePointToString(code) {
  if (code <= 65535) {
    return String.fromCharCode(code);
  }
  code -= 65536;
  return String.fromCharCode((code >> 10) + 55296, (code & 1023) + 56320);
}
var loneSurrogate = /(?:[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF])/;
var Position = function Position2(line, col) {
  this.line = line;
  this.column = col;
};
Position.prototype.offset = function offset(n) {
  return new Position(this.line, this.column + n);
};
var SourceLocation = function SourceLocation2(p, start, end) {
  this.start = start;
  this.end = end;
  if (p.sourceFile !== null) {
    this.source = p.sourceFile;
  }
};
function getLineInfo(input, offset2) {
  for (var line = 1, cur = 0; ; ) {
    var nextBreak = nextLineBreak(input, cur, offset2);
    if (nextBreak < 0) {
      return new Position(line, offset2 - cur);
    }
    ++line;
    cur = nextBreak;
  }
}
var defaultOptions = {
  // `ecmaVersion` indicates the ECMAScript version to parse. Must be
  // either 3, 5, 6 (or 2015), 7 (2016), 8 (2017), 9 (2018), 10
  // (2019), 11 (2020), 12 (2021), 13 (2022), 14 (2023), or `"latest"`
  // (the latest version the library supports). This influences
  // support for strict mode, the set of reserved words, and support
  // for new syntax features.
  ecmaVersion: null,
  // `sourceType` indicates the mode the code should be parsed in.
  // Can be either `"script"`, `"module"` or `"commonjs"`. This influences global
  // strict mode and parsing of `import` and `export` declarations.
  sourceType: "script",
  // When set to true, enable strict parsing mode even if `sourceType`
  // is `"script"`.
  strict: false,
  // `onInsertedSemicolon` can be a callback that will be called when
  // a semicolon is automatically inserted. It will be passed the
  // position of the inserted semicolon as an offset, and if
  // `locations` is enabled, it is given the location as a `{line,
  // column}` object as second argument.
  onInsertedSemicolon: null,
  // `onTrailingComma` is similar to `onInsertedSemicolon`, but for
  // trailing commas.
  onTrailingComma: null,
  // By default, reserved words are only enforced if ecmaVersion >= 5.
  // Set `allowReserved` to a boolean value to explicitly turn this on
  // an off. When this option has the value "never", reserved words
  // and keywords can also not be used as property names.
  allowReserved: null,
  // When enabled, a return at the top level is not considered an
  // error.
  allowReturnOutsideFunction: false,
  // When enabled, import/export statements are not constrained to
  // appearing at the top of the program, and an import.meta expression
  // in a script isn't considered an error.
  allowImportExportEverywhere: false,
  // By default, await identifiers are allowed to appear at the top-level scope only if ecmaVersion >= 2022.
  // When enabled, await identifiers are allowed to appear at the top-level scope,
  // but they are still not allowed in non-async functions.
  allowAwaitOutsideFunction: null,
  // When enabled, super identifiers are not constrained to
  // appearing in methods and do not raise an error when they appear elsewhere.
  allowSuperOutsideMethod: null,
  // When enabled, hashbang directive in the beginning of file is
  // allowed and treated as a line comment. Enabled by default when
  // `ecmaVersion` >= 2023.
  allowHashBang: false,
  // By default, the parser will verify that private properties are
  // only used in places where they are valid and have been declared.
  // Set this to false to turn such checks off.
  checkPrivateFields: true,
  // When `locations` is on, `loc` properties holding objects with
  // `start` and `end` properties in `{line, column}` form (with
  // line being 1-based and column 0-based) will be attached to the
  // nodes.
  locations: false,
  // Pass an optional `{line, column}` object to use for the start of
  // the parse. This is mostly useful when using `parseExpressionAt`
  // with `locations: true`, to prevent the parser from having to
  // determine the line position at the start position.
  startLocation: null,
  // A function can be passed as `onToken` option, which will
  // cause Acorn to call that function with object in the same
  // format as tokens returned from `tokenizer().getToken()`. Note
  // that you are not allowed to call the parser from the
  // callback—that will corrupt its internal state.
  onToken: null,
  // A function can be passed as `onComment` option, which will
  // cause Acorn to call that function with `(block, text, start,
  // end)` parameters whenever a comment is skipped. `block` is a
  // boolean indicating whether this is a block (`/* */`) comment,
  // `text` is the content of the comment, and `start` and `end` are
  // character offsets that denote the start and end of the comment.
  // When the `locations` option is on, two more parameters are
  // passed, the full `{line, column}` locations of the start and
  // end of the comments. Note that you are not allowed to call the
  // parser from the callback—that will corrupt its internal state.
  // When this option has an array as value, objects representing the
  // comments are pushed to it.
  onComment: null,
  // Nodes have their start and end characters offsets recorded in
  // `start` and `end` properties (directly on the node, rather than
  // the `loc` object, which holds line/column data. To also add a
  // [semi-standardized][range] `range` property holding a `[start,
  // end]` array with the same numbers, set the `ranges` option to
  // `true`.
  //
  // [range]: https://bugzilla.mozilla.org/show_bug.cgi?id=745678
  ranges: false,
  // It is possible to parse multiple files into a single AST by
  // passing the tree produced by parsing the first file as
  // `program` option in subsequent parses. This will add the
  // toplevel forms of the parsed file to the `Program` (top) node
  // of an existing parse tree.
  program: null,
  // When `locations` is on, you can pass this to record the source
  // file in every node's `loc` object.
  sourceFile: null,
  // This value, if given, is stored in every node, whether
  // `locations` is on or off.
  directSourceFile: null,
  // When enabled, parenthesized expressions are represented by
  // (non-standard) ParenthesizedExpression nodes
  preserveParens: false
};
var warnedAboutEcmaVersion = false;
function getOptions(opts) {
  var options = {};
  for (var opt2 in defaultOptions) {
    options[opt2] = opts && hasOwn(opts, opt2) ? opts[opt2] : defaultOptions[opt2];
  }
  if (options.ecmaVersion === "latest") {
    options.ecmaVersion = 1e8;
  } else if (options.ecmaVersion == null) {
    if (!warnedAboutEcmaVersion && typeof console === "object" && console.warn) {
      warnedAboutEcmaVersion = true;
      console.warn("Since Acorn 8.0.0, options.ecmaVersion is required.\nDefaulting to 2020, but this will stop working in the future.");
    }
    options.ecmaVersion = 11;
  } else if (options.ecmaVersion >= 2015) {
    options.ecmaVersion -= 2009;
  }
  if (options.allowReserved == null) {
    options.allowReserved = options.ecmaVersion < 5;
  }
  if (!opts || opts.allowHashBang == null) {
    options.allowHashBang = options.ecmaVersion >= 14;
  }
  if (isArray(options.onToken)) {
    var tokens = options.onToken;
    options.onToken = function(token) {
      return tokens.push(token);
    };
  }
  if (isArray(options.onComment)) {
    options.onComment = pushComment(options, options.onComment);
  }
  if (options.sourceType === "commonjs" && options.allowAwaitOutsideFunction) {
    throw new Error("Cannot use allowAwaitOutsideFunction with sourceType: commonjs");
  }
  return options;
}
function pushComment(options, array) {
  return function(block, text, start, end, startLoc, endLoc) {
    var comment = {
      type: block ? "Block" : "Line",
      value: text,
      start,
      end
    };
    if (options.locations) {
      comment.loc = new SourceLocation(this, startLoc, endLoc);
    }
    if (options.ranges) {
      comment.range = [start, end];
    }
    array.push(comment);
  };
}
var SCOPE_TOP = 1;
var SCOPE_FUNCTION = 2;
var SCOPE_ASYNC = 4;
var SCOPE_GENERATOR = 8;
var SCOPE_ARROW = 16;
var SCOPE_SIMPLE_CATCH = 32;
var SCOPE_SUPER = 64;
var SCOPE_DIRECT_SUPER = 128;
var SCOPE_CLASS_STATIC_BLOCK = 256;
var SCOPE_CLASS_FIELD_INIT = 512;
var SCOPE_SWITCH = 1024;
var SCOPE_VAR = SCOPE_TOP | SCOPE_FUNCTION | SCOPE_CLASS_STATIC_BLOCK;
function functionFlags(async, generator) {
  return SCOPE_FUNCTION | (async ? SCOPE_ASYNC : 0) | (generator ? SCOPE_GENERATOR : 0);
}
var BIND_NONE = 0;
var BIND_VAR = 1;
var BIND_LEXICAL = 2;
var BIND_FUNCTION = 3;
var BIND_SIMPLE_CATCH = 4;
var BIND_OUTSIDE = 5;
var Parser = function Parser2(options, input, startPos) {
  this.options = options = getOptions(options);
  this.sourceFile = options.sourceFile;
  this.keywords = wordsRegexp(keywords$1[options.ecmaVersion >= 6 ? 6 : options.sourceType === "module" ? "5module" : 5]);
  var reserved = "";
  if (options.allowReserved !== true) {
    reserved = reservedWords[options.ecmaVersion >= 6 ? 6 : options.ecmaVersion === 5 ? 5 : 3];
    if (options.sourceType === "module") {
      reserved += " await";
    }
  }
  this.reservedWords = wordsRegexp(reserved);
  var reservedStrict = (reserved ? reserved + " " : "") + reservedWords.strict;
  this.reservedWordsStrict = wordsRegexp(reservedStrict);
  this.reservedWordsStrictBind = wordsRegexp(reservedStrict + " " + reservedWords.strictBind);
  this.input = String(input);
  this.containsEsc = false;
  this.pos = startPos || 0;
  this.curLine = 1;
  if (options.startLocation) {
    this.lineStart = this.pos - options.startLocation.column;
    this.curLine = options.startLocation.line;
  } else if (startPos) {
    this.lineStart = this.input.lastIndexOf("\n", startPos - 1) + 1;
    if (this.options.locations) {
      this.curLine = this.input.slice(0, this.lineStart).split(lineBreak).length;
    }
  } else {
    this.lineStart = 0;
  }
  this.type = types$1.eof;
  this.value = null;
  this.start = this.end = this.pos;
  this.startLoc = this.endLoc = this.curPosition();
  this.lastTokEndLoc = this.lastTokStartLoc = null;
  this.lastTokStart = this.lastTokEnd = this.pos;
  this.context = this.initialContext();
  this.exprAllowed = true;
  this.inModule = options.sourceType === "module";
  this.strict = this.inModule || options.strict === true || this.strictDirective(this.pos);
  this.potentialArrowAt = -1;
  this.potentialArrowInForAwait = false;
  this.yieldPos = this.awaitPos = this.awaitIdentPos = 0;
  this.labels = [];
  this.undefinedExports = /* @__PURE__ */ Object.create(null);
  if (this.pos === 0 && options.allowHashBang && this.input.slice(0, 2) === "#!") {
    this.skipLineComment(2);
  }
  this.scopeStack = [];
  this.enterScope(
    this.options.sourceType === "commonjs" ? SCOPE_FUNCTION : SCOPE_TOP
  );
  this.regexpState = null;
  this.privateNameStack = [];
};
var prototypeAccessors = { inFunction: { configurable: true }, inGenerator: { configurable: true }, inAsync: { configurable: true }, canAwait: { configurable: true }, allowReturn: { configurable: true }, allowSuper: { configurable: true }, allowDirectSuper: { configurable: true }, treatFunctionsAsVar: { configurable: true }, allowNewDotTarget: { configurable: true }, allowUsing: { configurable: true }, inClassStaticBlock: { configurable: true } };
Parser.prototype.parse = function parse() {
  var this$1$1 = this;
  var node = this.options.program || this.startNode();
  this.nextToken();
  return this.catchStackOverflow(function() {
    return this$1$1.parseTopLevel(node);
  });
};
prototypeAccessors.inFunction.get = function() {
  return (this.currentVarScope().flags & SCOPE_FUNCTION) > 0;
};
prototypeAccessors.inGenerator.get = function() {
  return (this.currentVarScope().flags & SCOPE_GENERATOR) > 0;
};
prototypeAccessors.inAsync.get = function() {
  return (this.currentVarScope().flags & SCOPE_ASYNC) > 0;
};
prototypeAccessors.canAwait.get = function() {
  for (var i2 = this.scopeStack.length - 1; i2 >= 0; i2--) {
    var ref2 = this.scopeStack[i2];
    var flags = ref2.flags;
    if (flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT)) {
      return false;
    }
    if (flags & SCOPE_FUNCTION) {
      return (flags & SCOPE_ASYNC) > 0;
    }
  }
  return this.inModule && this.options.ecmaVersion >= 13 || this.options.allowAwaitOutsideFunction;
};
prototypeAccessors.allowReturn.get = function() {
  if (this.inFunction) {
    return true;
  }
  if (this.options.allowReturnOutsideFunction && this.currentVarScope().flags & SCOPE_TOP) {
    return true;
  }
  return false;
};
prototypeAccessors.allowSuper.get = function() {
  var ref2 = this.currentThisScope();
  var flags = ref2.flags;
  return (flags & SCOPE_SUPER) > 0 || this.options.allowSuperOutsideMethod;
};
prototypeAccessors.allowDirectSuper.get = function() {
  return (this.currentThisScope().flags & SCOPE_DIRECT_SUPER) > 0;
};
prototypeAccessors.treatFunctionsAsVar.get = function() {
  return this.treatFunctionsAsVarInScope(this.currentScope());
};
prototypeAccessors.allowNewDotTarget.get = function() {
  for (var i2 = this.scopeStack.length - 1; i2 >= 0; i2--) {
    var ref2 = this.scopeStack[i2];
    var flags = ref2.flags;
    if (flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT) || flags & SCOPE_FUNCTION && !(flags & SCOPE_ARROW)) {
      return true;
    }
  }
  return false;
};
prototypeAccessors.allowUsing.get = function() {
  var ref2 = this.currentScope();
  var flags = ref2.flags;
  if (flags & SCOPE_SWITCH) {
    return false;
  }
  if (!this.inModule && flags & SCOPE_TOP) {
    return false;
  }
  return true;
};
prototypeAccessors.inClassStaticBlock.get = function() {
  return (this.currentVarScope().flags & SCOPE_CLASS_STATIC_BLOCK) > 0;
};
Parser.extend = function extend() {
  var plugins = [], len = arguments.length;
  while (len--) plugins[len] = arguments[len];
  var cls = this;
  for (var i2 = 0; i2 < plugins.length; i2++) {
    cls = plugins[i2](cls);
  }
  return cls;
};
Parser.parse = function parse2(input, options) {
  return new this(options, input).parse();
};
Parser.parseExpressionAt = function parseExpressionAt(input, pos, options) {
  var parser = new this(options, input, pos);
  parser.nextToken();
  return parser.parseExpression();
};
Parser.tokenizer = function tokenizer(input, options) {
  return new this(options, input);
};
Object.defineProperties(Parser.prototype, prototypeAccessors);
var pp$9 = Parser.prototype;
var literal = /^(?:'((?:\\[^]|[^'\\])*?)'|"((?:\\[^]|[^"\\])*?)")/;
pp$9.strictDirective = function(start) {
  if (this.options.ecmaVersion < 5) {
    return false;
  }
  for (; ; ) {
    skipWhiteSpace.lastIndex = start;
    start += skipWhiteSpace.exec(this.input)[0].length;
    var match = literal.exec(this.input.slice(start));
    if (!match) {
      return false;
    }
    if ((match[1] || match[2]) === "use strict") {
      skipWhiteSpace.lastIndex = start + match[0].length;
      var spaceAfter = skipWhiteSpace.exec(this.input), end = spaceAfter.index + spaceAfter[0].length;
      var next = this.input.charAt(end);
      return next === ";" || next === "}" || lineBreak.test(spaceAfter[0]) && !(/[(`.[+\-/*%<>=,?^&]/.test(next) || next === "!" && this.input.charAt(end + 1) === "=" || next === "i" && keywordOpAt(this, end));
    }
    start += match[0].length;
    skipWhiteSpace.lastIndex = start;
    start += skipWhiteSpace.exec(this.input)[0].length;
    if (this.input[start] === ";") {
      start++;
    }
  }
};
function keywordOpAt(parser, pos) {
  var end = pos + 1, stop = Math.min(parser.input.length, pos + 11);
  while (end < stop) {
    var ch = parser.fullCharCodeAt(end);
    if (!isIdentifierChar(ch, true)) {
      break;
    }
    end += ch <= 65535 ? 1 : 2;
  }
  return end === pos + 2 && parser.input.slice(pos, end) === "in" || end === pos + 10 && parser.input.slice(pos, end) === "instanceof";
}
pp$9.eat = function(type) {
  if (this.type === type) {
    this.next();
    return true;
  } else {
    return false;
  }
};
pp$9.isContextual = function(name) {
  return this.type === types$1.name && this.value === name && !this.containsEsc;
};
pp$9.eatContextual = function(name) {
  if (!this.isContextual(name)) {
    return false;
  }
  this.next();
  return true;
};
pp$9.catchStackOverflow = function(f) {
  try {
    return f();
  } catch (e) {
    if (e instanceof Error && (/\bstack\b.*\b(exceeded|overflow)\b/i.test(e.message) || /\btoo much recursion\b/i.test(e.message))) {
      this.raise(this.start, "Not enough stack space to parse input");
    } else {
      throw e;
    }
  }
};
pp$9.expectContextual = function(name) {
  if (!this.eatContextual(name)) {
    this.unexpected();
  }
};
pp$9.canInsertSemicolon = function() {
  return this.type === types$1.eof || this.type === types$1.braceR || lineBreak.test(this.input.slice(this.lastTokEnd, this.start));
};
pp$9.insertSemicolon = function() {
  if (this.canInsertSemicolon()) {
    if (this.options.onInsertedSemicolon) {
      this.options.onInsertedSemicolon(this.lastTokEnd, this.lastTokEndLoc);
    }
    return true;
  }
};
pp$9.semicolon = function() {
  if (!this.eat(types$1.semi) && !this.insertSemicolon()) {
    this.unexpected();
  }
};
pp$9.afterTrailingComma = function(tokType, notNext) {
  if (this.type === tokType) {
    if (this.options.onTrailingComma) {
      this.options.onTrailingComma(this.lastTokStart, this.lastTokStartLoc);
    }
    if (!notNext) {
      this.next();
    }
    return true;
  }
};
pp$9.expect = function(type) {
  this.eat(type) || this.unexpected();
};
pp$9.unexpected = function(pos) {
  this.raise(pos != null ? pos : this.start, "Unexpected token");
};
var DestructuringErrors = function DestructuringErrors2() {
  this.shorthandAssign = this.trailingComma = this.parenthesizedAssign = this.parenthesizedBind = this.doubleProto = -1;
};
pp$9.checkPatternErrors = function(refDestructuringErrors, isAssign) {
  if (!refDestructuringErrors) {
    return;
  }
  if (refDestructuringErrors.trailingComma > -1) {
    this.raiseRecoverable(refDestructuringErrors.trailingComma, "Comma is not permitted after the rest element");
  }
  var parens = isAssign ? refDestructuringErrors.parenthesizedAssign : refDestructuringErrors.parenthesizedBind;
  if (parens > -1) {
    this.raiseRecoverable(parens, isAssign ? "Assigning to rvalue" : "Parenthesized pattern");
  }
};
pp$9.checkExpressionErrors = function(refDestructuringErrors, andThrow) {
  if (!refDestructuringErrors) {
    return false;
  }
  var shorthandAssign = refDestructuringErrors.shorthandAssign;
  var doubleProto = refDestructuringErrors.doubleProto;
  if (!andThrow) {
    return shorthandAssign >= 0 || doubleProto >= 0;
  }
  if (shorthandAssign >= 0) {
    this.raise(shorthandAssign, "Shorthand property assignments are valid only in destructuring patterns");
  }
  if (doubleProto >= 0) {
    this.raiseRecoverable(doubleProto, "Redefinition of __proto__ property");
  }
};
pp$9.checkYieldAwaitInDefaultParams = function() {
  if (this.yieldPos && (!this.awaitPos || this.yieldPos < this.awaitPos)) {
    this.raise(this.yieldPos, "Yield expression cannot be a default value");
  }
  if (this.awaitPos) {
    this.raise(this.awaitPos, "Await expression cannot be a default value");
  }
};
pp$9.isSimpleAssignTarget = function(expr) {
  if (expr.type === "ParenthesizedExpression") {
    return this.isSimpleAssignTarget(expr.expression);
  }
  return expr.type === "Identifier" || expr.type === "MemberExpression";
};
var pp$8 = Parser.prototype;
pp$8.parseTopLevel = function(node) {
  var exports$1 = /* @__PURE__ */ Object.create(null);
  if (!node.body) {
    node.body = [];
  }
  while (this.type !== types$1.eof) {
    var stmt = this.parseStatement(null, true, exports$1);
    node.body.push(stmt);
  }
  if (this.inModule) {
    for (var i2 = 0, list2 = Object.keys(this.undefinedExports); i2 < list2.length; i2 += 1) {
      var name = list2[i2];
      this.raiseRecoverable(this.undefinedExports[name].start, "Export '" + name + "' is not defined");
    }
  }
  this.adaptDirectivePrologue(node.body);
  this.next();
  node.sourceType = this.options.sourceType === "commonjs" ? "script" : this.options.sourceType;
  return this.finishNode(node, "Program");
};
var loopLabel = { kind: "loop" };
var switchLabel = { kind: "switch" };
pp$8.isLet = function(context) {
  if (this.options.ecmaVersion < 6 || !this.isContextual("let")) {
    return false;
  }
  skipWhiteSpace.lastIndex = this.pos;
  var skip = skipWhiteSpace.exec(this.input);
  var next = this.pos + skip[0].length, nextCh = this.fullCharCodeAt(next);
  if (nextCh === 91 || nextCh === 92) {
    return true;
  }
  if (context) {
    return false;
  }
  if (nextCh === 123) {
    return true;
  }
  if (isIdentifierStart(nextCh)) {
    var start = next;
    do {
      next += nextCh <= 65535 ? 1 : 2;
    } while (isIdentifierChar(nextCh = this.fullCharCodeAt(next)));
    if (nextCh === 92) {
      return true;
    }
    var ident = this.input.slice(start, next);
    if (!keywordRelationalOperator.test(ident)) {
      return true;
    }
  }
  return false;
};
pp$8.isAsyncFunction = function() {
  if (this.options.ecmaVersion < 8 || !this.isContextual("async")) {
    return false;
  }
  skipWhiteSpace.lastIndex = this.pos;
  var skip = skipWhiteSpace.exec(this.input);
  var next = this.pos + skip[0].length, after;
  return !lineBreak.test(this.input.slice(this.pos, next)) && this.input.slice(next, next + 8) === "function" && (next + 8 === this.input.length || !(isIdentifierChar(after = this.fullCharCodeAt(next + 8)) || after === 92));
};
pp$8.isUsingKeyword = function(isAwaitUsing, isFor) {
  if (this.options.ecmaVersion < 17 || !this.isContextual(isAwaitUsing ? "await" : "using")) {
    return false;
  }
  skipWhiteSpace.lastIndex = this.pos;
  var skip = skipWhiteSpace.exec(this.input);
  var next = this.pos + skip[0].length;
  if (lineBreak.test(this.input.slice(this.pos, next))) {
    return false;
  }
  if (isAwaitUsing) {
    var usingEndPos = next + 5, after;
    if (this.input.slice(next, usingEndPos) !== "using" || usingEndPos === this.input.length || isIdentifierChar(after = this.fullCharCodeAt(usingEndPos)) || after === 92) {
      return false;
    }
    skipWhiteSpace.lastIndex = usingEndPos;
    var skipAfterUsing = skipWhiteSpace.exec(this.input);
    next = usingEndPos + skipAfterUsing[0].length;
    if (skipAfterUsing && lineBreak.test(this.input.slice(usingEndPos, next))) {
      return false;
    }
  }
  var ch = this.fullCharCodeAt(next);
  if (!isIdentifierStart(ch) && ch !== 92) {
    return false;
  }
  var idStart = next;
  do {
    next += ch <= 65535 ? 1 : 2;
  } while (isIdentifierChar(ch = this.fullCharCodeAt(next)));
  if (ch === 92) {
    return true;
  }
  var id = this.input.slice(idStart, next);
  if (keywordRelationalOperator.test(id)) {
    return false;
  }
  if (isFor && !isAwaitUsing && id === "of") {
    skipWhiteSpace.lastIndex = next;
    var skipAfterOf = skipWhiteSpace.exec(this.input);
    next = next + skipAfterOf[0].length;
    if (this.input.charCodeAt(next) !== 61 || // Check for ==, === and => operators
    (ch = this.input.charCodeAt(next + 1)) === 61 || ch === 62) {
      return false;
    }
  }
  return true;
};
pp$8.isAwaitUsing = function(isFor) {
  return this.isUsingKeyword(true, isFor);
};
pp$8.isUsing = function(isFor) {
  return this.isUsingKeyword(false, isFor);
};
pp$8.parseStatement = function(context, topLevel, exports$1) {
  var starttype = this.type, node = this.startNode(), kind;
  if (this.isLet(context)) {
    starttype = types$1._var;
    kind = "let";
  }
  switch (starttype) {
    case types$1._break:
    case types$1._continue:
      return this.parseBreakContinueStatement(node, starttype.keyword);
    case types$1._debugger:
      return this.parseDebuggerStatement(node);
    case types$1._do:
      return this.parseDoStatement(node);
    case types$1._for:
      return this.parseForStatement(node);
    case types$1._function:
      if (context && (this.strict || context !== "if" && context !== "label") && this.options.ecmaVersion >= 6) {
        this.unexpected();
      }
      return this.parseFunctionStatement(node, false, !context);
    case types$1._class:
      if (context) {
        this.unexpected();
      }
      return this.parseClass(node, true);
    case types$1._if:
      return this.parseIfStatement(node);
    case types$1._return:
      return this.parseReturnStatement(node);
    case types$1._switch:
      return this.parseSwitchStatement(node);
    case types$1._throw:
      return this.parseThrowStatement(node);
    case types$1._try:
      return this.parseTryStatement(node);
    case types$1._const:
    case types$1._var:
      kind = kind || this.value;
      if (context && kind !== "var") {
        this.unexpected();
      }
      return this.parseVarStatement(node, kind);
    case types$1._while:
      return this.parseWhileStatement(node);
    case types$1._with:
      return this.parseWithStatement(node);
    case types$1.braceL:
      return this.parseBlock(true, node);
    case types$1.semi:
      return this.parseEmptyStatement(node);
    case types$1._export:
    case types$1._import:
      if (this.options.ecmaVersion > 10 && starttype === types$1._import) {
        skipWhiteSpace.lastIndex = this.pos;
        var skip = skipWhiteSpace.exec(this.input);
        var next = this.pos + skip[0].length, nextCh = this.input.charCodeAt(next);
        if (nextCh === 40 || nextCh === 46) {
          return this.parseExpressionStatement(node, this.parseExpression());
        }
      }
      if (!this.options.allowImportExportEverywhere) {
        if (!topLevel) {
          this.raise(this.start, "'import' and 'export' may only appear at the top level");
        }
        if (!this.inModule) {
          this.raise(this.start, "'import' and 'export' may appear only with 'sourceType: module'");
        }
      }
      return starttype === types$1._import ? this.parseImport(node) : this.parseExport(node, exports$1);
    // If the statement does not start with a statement keyword or a
    // brace, it's an ExpressionStatement or LabeledStatement. We
    // simply start parsing an expression, and afterwards, if the
    // next token is a colon and the expression was a simple
    // Identifier node, we switch to interpreting it as a label.
    default:
      if (this.isAsyncFunction()) {
        if (context) {
          this.unexpected();
        }
        this.next();
        return this.parseFunctionStatement(node, true, !context);
      }
      var usingKind = this.isAwaitUsing(false) ? "await using" : this.isUsing(false) ? "using" : null;
      if (usingKind) {
        if (!this.allowUsing) {
          this.raise(this.start, "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement");
        }
        if (context) {
          this.raise(this.start, "Using declaration is not allowed in single-statement positions");
        }
        if (usingKind === "await using") {
          if (!this.canAwait) {
            this.raise(this.start, "Await using cannot appear outside of async function");
          }
          this.next();
        }
        this.next();
        this.parseVar(node, false, usingKind);
        this.semicolon();
        return this.finishNode(node, "VariableDeclaration");
      }
      var maybeName = this.value, expr = this.parseExpression();
      if (starttype === types$1.name && expr.type === "Identifier" && this.eat(types$1.colon)) {
        return this.parseLabeledStatement(node, maybeName, expr, context);
      } else {
        return this.parseExpressionStatement(node, expr);
      }
  }
};
pp$8.parseBreakContinueStatement = function(node, keyword) {
  var isBreak = keyword === "break";
  this.next();
  if (this.eat(types$1.semi) || this.insertSemicolon()) {
    node.label = null;
  } else if (this.type !== types$1.name) {
    this.unexpected();
  } else {
    node.label = this.parseIdent();
    this.semicolon();
  }
  var i2 = 0;
  for (; i2 < this.labels.length; ++i2) {
    var lab = this.labels[i2];
    if (node.label == null || lab.name === node.label.name) {
      if (lab.kind != null && (isBreak || lab.kind === "loop")) {
        break;
      }
      if (node.label && isBreak) {
        break;
      }
    }
  }
  if (i2 === this.labels.length) {
    this.raise(node.start, "Unsyntactic " + keyword);
  }
  return this.finishNode(node, isBreak ? "BreakStatement" : "ContinueStatement");
};
pp$8.parseDebuggerStatement = function(node) {
  this.next();
  this.semicolon();
  return this.finishNode(node, "DebuggerStatement");
};
pp$8.parseDoStatement = function(node) {
  this.next();
  this.labels.push(loopLabel);
  node.body = this.parseStatement("do");
  this.labels.pop();
  this.expect(types$1._while);
  node.test = this.parseParenExpression();
  if (this.options.ecmaVersion >= 6) {
    this.eat(types$1.semi);
  } else {
    this.semicolon();
  }
  return this.finishNode(node, "DoWhileStatement");
};
pp$8.parseForStatement = function(node) {
  this.next();
  var awaitAt = this.options.ecmaVersion >= 9 && this.canAwait && this.eatContextual("await") ? this.lastTokStart : -1;
  this.labels.push(loopLabel);
  this.enterScope(0);
  this.expect(types$1.parenL);
  if (this.type === types$1.semi) {
    if (awaitAt > -1) {
      this.unexpected(awaitAt);
    }
    return this.parseFor(node, null);
  }
  var isLet = this.isLet();
  if (this.type === types$1._var || this.type === types$1._const || isLet) {
    var init$1 = this.startNode(), kind = isLet ? "let" : this.value;
    this.next();
    this.parseVar(init$1, true, kind);
    this.finishNode(init$1, "VariableDeclaration");
    return this.parseForAfterInit(node, init$1, awaitAt);
  }
  var startsWithLet = this.isContextual("let"), isForOf = false;
  var usingKind = this.isUsing(true) ? "using" : this.isAwaitUsing(true) ? "await using" : null;
  if (usingKind) {
    var init$2 = this.startNode();
    this.next();
    if (usingKind === "await using") {
      if (!this.canAwait) {
        this.raise(this.start, "Await using cannot appear outside of async function");
      }
      this.next();
    }
    this.parseVar(init$2, true, usingKind);
    this.finishNode(init$2, "VariableDeclaration");
    return this.parseForAfterInit(node, init$2, awaitAt);
  }
  var containsEsc = this.containsEsc;
  var refDestructuringErrors = new DestructuringErrors();
  var initPos = this.start;
  var init = awaitAt > -1 ? this.parseExprSubscripts(refDestructuringErrors, "await") : this.parseExpression(true, refDestructuringErrors);
  if (this.type === types$1._in || (isForOf = this.options.ecmaVersion >= 6 && this.isContextual("of"))) {
    if (awaitAt > -1) {
      if (this.type === types$1._in) {
        this.unexpected(awaitAt);
      }
      node.await = true;
    } else if (isForOf && this.options.ecmaVersion >= 8) {
      if (init.start === initPos && !containsEsc && init.type === "Identifier" && init.name === "async") {
        this.unexpected();
      } else if (this.options.ecmaVersion >= 9) {
        node.await = false;
      }
    }
    if (startsWithLet && isForOf) {
      this.raise(init.start, "The left-hand side of a for-of loop may not start with 'let'.");
    }
    this.toAssignable(init, false, refDestructuringErrors);
    this.checkLValPattern(init);
    return this.parseForIn(node, init);
  } else {
    this.checkExpressionErrors(refDestructuringErrors, true);
  }
  if (awaitAt > -1) {
    this.unexpected(awaitAt);
  }
  return this.parseFor(node, init);
};
pp$8.parseForAfterInit = function(node, init, awaitAt) {
  if ((this.type === types$1._in || this.options.ecmaVersion >= 6 && this.isContextual("of")) && init.declarations.length === 1) {
    if (this.type === types$1._in) {
      if ((init.kind === "using" || init.kind === "await using") && !init.declarations[0].init) {
        this.raise(this.start, "Using declaration is not allowed in for-in loops");
      }
      if (this.options.ecmaVersion >= 9 && awaitAt > -1) {
        this.unexpected(awaitAt);
      }
    } else if (this.options.ecmaVersion >= 9) {
      node.await = awaitAt > -1;
    }
    return this.parseForIn(node, init);
  }
  if (awaitAt > -1) {
    this.unexpected(awaitAt);
  }
  return this.parseFor(node, init);
};
pp$8.parseFunctionStatement = function(node, isAsync, declarationPosition) {
  this.next();
  return this.parseFunction(node, FUNC_STATEMENT | (declarationPosition ? 0 : FUNC_HANGING_STATEMENT), false, isAsync);
};
pp$8.parseIfStatement = function(node) {
  this.next();
  node.test = this.parseParenExpression();
  node.consequent = this.parseStatement("if");
  node.alternate = this.eat(types$1._else) ? this.parseStatement("if") : null;
  return this.finishNode(node, "IfStatement");
};
pp$8.parseReturnStatement = function(node) {
  if (!this.allowReturn) {
    this.raise(this.start, "'return' outside of function");
  }
  this.next();
  if (this.eat(types$1.semi) || this.insertSemicolon()) {
    node.argument = null;
  } else {
    node.argument = this.parseExpression();
    this.semicolon();
  }
  return this.finishNode(node, "ReturnStatement");
};
pp$8.parseSwitchStatement = function(node) {
  this.next();
  node.discriminant = this.parseParenExpression();
  node.cases = [];
  this.expect(types$1.braceL);
  this.labels.push(switchLabel);
  this.enterScope(SCOPE_SWITCH);
  var cur;
  for (var sawDefault = false; this.type !== types$1.braceR; ) {
    if (this.type === types$1._case || this.type === types$1._default) {
      var isCase = this.type === types$1._case;
      if (cur) {
        this.finishNode(cur, "SwitchCase");
      }
      node.cases.push(cur = this.startNode());
      cur.consequent = [];
      this.next();
      if (isCase) {
        cur.test = this.parseExpression();
      } else {
        if (sawDefault) {
          this.raiseRecoverable(this.lastTokStart, "Multiple default clauses");
        }
        sawDefault = true;
        cur.test = null;
      }
      this.expect(types$1.colon);
    } else {
      if (!cur) {
        this.unexpected();
      }
      cur.consequent.push(this.parseStatement(null));
    }
  }
  this.exitScope();
  if (cur) {
    this.finishNode(cur, "SwitchCase");
  }
  this.next();
  this.labels.pop();
  return this.finishNode(node, "SwitchStatement");
};
pp$8.parseThrowStatement = function(node) {
  this.next();
  if (lineBreak.test(this.input.slice(this.lastTokEnd, this.start))) {
    this.raise(this.lastTokEnd, "Illegal newline after throw");
  }
  node.argument = this.parseExpression();
  this.semicolon();
  return this.finishNode(node, "ThrowStatement");
};
var empty$1 = [];
pp$8.parseCatchClauseParam = function() {
  var param = this.parseBindingAtom();
  var simple2 = param.type === "Identifier";
  this.enterScope(simple2 ? SCOPE_SIMPLE_CATCH : 0);
  this.checkLValPattern(param, simple2 ? BIND_SIMPLE_CATCH : BIND_LEXICAL);
  this.expect(types$1.parenR);
  return param;
};
pp$8.parseTryStatement = function(node) {
  this.next();
  node.block = this.parseBlock();
  node.handler = null;
  if (this.type === types$1._catch) {
    var clause = this.startNode();
    this.next();
    if (this.eat(types$1.parenL)) {
      clause.param = this.parseCatchClauseParam();
    } else {
      if (this.options.ecmaVersion < 10) {
        this.unexpected();
      }
      clause.param = null;
      this.enterScope(0);
    }
    clause.body = this.parseBlock(false);
    this.exitScope();
    node.handler = this.finishNode(clause, "CatchClause");
  }
  node.finalizer = this.eat(types$1._finally) ? this.parseBlock() : null;
  if (!node.handler && !node.finalizer) {
    this.raise(node.start, "Missing catch or finally clause");
  }
  return this.finishNode(node, "TryStatement");
};
pp$8.parseVarStatement = function(node, kind, allowMissingInitializer) {
  this.next();
  this.parseVar(node, false, kind, allowMissingInitializer);
  this.semicolon();
  return this.finishNode(node, "VariableDeclaration");
};
pp$8.parseWhileStatement = function(node) {
  this.next();
  node.test = this.parseParenExpression();
  this.labels.push(loopLabel);
  node.body = this.parseStatement("while");
  this.labels.pop();
  return this.finishNode(node, "WhileStatement");
};
pp$8.parseWithStatement = function(node) {
  if (this.strict) {
    this.raise(this.start, "'with' in strict mode");
  }
  this.next();
  node.object = this.parseParenExpression();
  node.body = this.parseStatement("with");
  return this.finishNode(node, "WithStatement");
};
pp$8.parseEmptyStatement = function(node) {
  this.next();
  return this.finishNode(node, "EmptyStatement");
};
pp$8.parseLabeledStatement = function(node, maybeName, expr, context) {
  for (var i$1 = 0, list2 = this.labels; i$1 < list2.length; i$1 += 1) {
    var label = list2[i$1];
    if (label.name === maybeName) {
      this.raise(expr.start, "Label '" + maybeName + "' is already declared");
    }
  }
  var kind = this.type.isLoop ? "loop" : this.type === types$1._switch ? "switch" : null;
  for (var i2 = this.labels.length - 1; i2 >= 0; i2--) {
    var label$1 = this.labels[i2];
    if (label$1.statementStart === node.start) {
      label$1.statementStart = this.start;
      label$1.kind = kind;
    } else {
      break;
    }
  }
  this.labels.push({ name: maybeName, kind, statementStart: this.start });
  node.body = this.parseStatement(context ? context.indexOf("label") === -1 ? context + "label" : context : "label");
  this.labels.pop();
  node.label = expr;
  return this.finishNode(node, "LabeledStatement");
};
pp$8.parseExpressionStatement = function(node, expr) {
  node.expression = expr;
  this.semicolon();
  return this.finishNode(node, "ExpressionStatement");
};
pp$8.parseBlock = function(createNewLexicalScope, node, exitStrict) {
  if (createNewLexicalScope === void 0) createNewLexicalScope = true;
  if (node === void 0) node = this.startNode();
  node.body = [];
  this.expect(types$1.braceL);
  if (createNewLexicalScope) {
    this.enterScope(0);
  }
  while (this.type !== types$1.braceR) {
    var stmt = this.parseStatement(null);
    node.body.push(stmt);
  }
  if (exitStrict) {
    this.strict = false;
  }
  this.next();
  if (createNewLexicalScope) {
    this.exitScope();
  }
  return this.finishNode(node, "BlockStatement");
};
pp$8.parseFor = function(node, init) {
  node.init = init;
  this.expect(types$1.semi);
  node.test = this.type === types$1.semi ? null : this.parseExpression();
  this.expect(types$1.semi);
  node.update = this.type === types$1.parenR ? null : this.parseExpression();
  this.expect(types$1.parenR);
  node.body = this.parseStatement("for");
  this.exitScope();
  this.labels.pop();
  return this.finishNode(node, "ForStatement");
};
pp$8.parseForIn = function(node, init) {
  var isForIn = this.type === types$1._in;
  this.next();
  if (init.type === "VariableDeclaration" && init.declarations[0].init != null && (!isForIn || this.options.ecmaVersion < 8 || this.strict || init.kind !== "var" || init.declarations[0].id.type !== "Identifier")) {
    this.raise(
      init.start,
      (isForIn ? "for-in" : "for-of") + " loop variable declaration may not have an initializer"
    );
  }
  node.left = init;
  node.right = isForIn ? this.parseExpression() : this.parseMaybeAssign();
  this.expect(types$1.parenR);
  node.body = this.parseStatement("for");
  this.exitScope();
  this.labels.pop();
  return this.finishNode(node, isForIn ? "ForInStatement" : "ForOfStatement");
};
pp$8.parseVar = function(node, isFor, kind, allowMissingInitializer) {
  node.declarations = [];
  node.kind = kind;
  for (; ; ) {
    var decl = this.startNode();
    this.parseVarId(decl, kind);
    if (this.eat(types$1.eq)) {
      decl.init = this.parseMaybeAssign(isFor);
    } else if (!allowMissingInitializer && kind === "const" && !(this.type === types$1._in || this.options.ecmaVersion >= 6 && this.isContextual("of"))) {
      this.unexpected();
    } else if (!allowMissingInitializer && (kind === "using" || kind === "await using") && this.options.ecmaVersion >= 17 && this.type !== types$1._in && !this.isContextual("of")) {
      this.raise(this.lastTokEnd, "Missing initializer in " + kind + " declaration");
    } else if (!allowMissingInitializer && decl.id.type !== "Identifier" && !(isFor && (this.type === types$1._in || this.isContextual("of")))) {
      this.raise(this.lastTokEnd, "Complex binding patterns require an initialization value");
    } else {
      decl.init = null;
    }
    node.declarations.push(this.finishNode(decl, "VariableDeclarator"));
    if (!this.eat(types$1.comma)) {
      break;
    }
  }
  return node;
};
pp$8.parseVarId = function(decl, kind) {
  decl.id = kind === "using" || kind === "await using" ? this.parseIdent() : this.parseBindingAtom();
  this.checkLValPattern(decl.id, kind === "var" ? BIND_VAR : BIND_LEXICAL, false);
};
var FUNC_STATEMENT = 1;
var FUNC_HANGING_STATEMENT = 2;
var FUNC_NULLABLE_ID = 4;
pp$8.parseFunction = function(node, statement, allowExpressionBody, isAsync, forInit) {
  this.initFunction(node);
  if (this.options.ecmaVersion >= 9 || this.options.ecmaVersion >= 6 && !isAsync) {
    if (this.type === types$1.star && statement & FUNC_HANGING_STATEMENT) {
      this.unexpected();
    }
    node.generator = this.eat(types$1.star);
  }
  if (this.options.ecmaVersion >= 8) {
    node.async = !!isAsync;
  }
  if (statement & FUNC_STATEMENT) {
    node.id = statement & FUNC_NULLABLE_ID && this.type !== types$1.name ? null : this.parseIdent();
    if (node.id && !(statement & FUNC_HANGING_STATEMENT)) {
      this.checkLValSimple(node.id, this.strict || node.generator || node.async ? this.treatFunctionsAsVar ? BIND_VAR : BIND_LEXICAL : BIND_FUNCTION);
    }
  }
  var oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
  this.yieldPos = 0;
  this.awaitPos = 0;
  this.awaitIdentPos = 0;
  this.enterScope(functionFlags(node.async, node.generator));
  if (!(statement & FUNC_STATEMENT)) {
    node.id = this.type === types$1.name ? this.parseIdent() : null;
  }
  this.parseFunctionParams(node);
  this.parseFunctionBody(node, allowExpressionBody, false, forInit);
  this.yieldPos = oldYieldPos;
  this.awaitPos = oldAwaitPos;
  this.awaitIdentPos = oldAwaitIdentPos;
  return this.finishNode(node, statement & FUNC_STATEMENT ? "FunctionDeclaration" : "FunctionExpression");
};
pp$8.parseFunctionParams = function(node) {
  this.expect(types$1.parenL);
  node.params = this.parseBindingList(types$1.parenR, false, this.options.ecmaVersion >= 8);
  this.checkYieldAwaitInDefaultParams();
};
pp$8.parseClass = function(node, isStatement) {
  this.next();
  var oldStrict = this.strict;
  this.strict = true;
  this.parseClassId(node, isStatement);
  this.parseClassSuper(node);
  var privateNameMap = this.enterClassBody();
  var classBody = this.startNode();
  var hadConstructor = false;
  classBody.body = [];
  this.expect(types$1.braceL);
  while (this.type !== types$1.braceR) {
    var element = this.parseClassElement(node.superClass !== null);
    if (element) {
      classBody.body.push(element);
      if (element.type === "MethodDefinition" && element.kind === "constructor") {
        if (hadConstructor) {
          this.raiseRecoverable(element.start, "Duplicate constructor in the same class");
        }
        hadConstructor = true;
      } else if (element.key && element.key.type === "PrivateIdentifier" && isPrivateNameConflicted(privateNameMap, element)) {
        this.raiseRecoverable(element.key.start, "Identifier '#" + element.key.name + "' has already been declared");
      }
    }
  }
  this.strict = oldStrict;
  this.next();
  node.body = this.finishNode(classBody, "ClassBody");
  this.exitClassBody();
  return this.finishNode(node, isStatement ? "ClassDeclaration" : "ClassExpression");
};
pp$8.parseClassElement = function(constructorAllowsSuper) {
  if (this.eat(types$1.semi)) {
    return null;
  }
  var ecmaVersion2 = this.options.ecmaVersion;
  var node = this.startNode();
  var keyName = "";
  var isGenerator = false;
  var isAsync = false;
  var kind = "method";
  var isStatic = false;
  if (this.eatContextual("static")) {
    if (ecmaVersion2 >= 13 && this.eat(types$1.braceL)) {
      this.parseClassStaticBlock(node);
      return node;
    }
    if (this.isClassElementNameStart() || this.type === types$1.star) {
      isStatic = true;
    } else {
      keyName = "static";
    }
  }
  node.static = isStatic;
  if (!keyName && ecmaVersion2 >= 8 && this.eatContextual("async")) {
    if ((this.isClassElementNameStart() || this.type === types$1.star) && !this.canInsertSemicolon()) {
      isAsync = true;
    } else {
      keyName = "async";
    }
  }
  if (!keyName && (ecmaVersion2 >= 9 || !isAsync) && this.eat(types$1.star)) {
    isGenerator = true;
  }
  if (!keyName && !isAsync && !isGenerator) {
    var lastValue = this.value;
    if (this.eatContextual("get") || this.eatContextual("set")) {
      if (this.isClassElementNameStart()) {
        kind = lastValue;
      } else {
        keyName = lastValue;
      }
    }
  }
  if (keyName) {
    node.computed = false;
    node.key = this.startNodeAt(this.lastTokStart, this.lastTokStartLoc);
    node.key.name = keyName;
    this.finishNode(node.key, "Identifier");
  } else {
    this.parseClassElementName(node);
  }
  if (ecmaVersion2 < 13 || this.type === types$1.parenL || kind !== "method" || isGenerator || isAsync) {
    var isConstructor = !node.static && checkKeyName(node, "constructor");
    var allowsDirectSuper = isConstructor && constructorAllowsSuper;
    if (isConstructor && kind !== "method") {
      this.raise(node.key.start, "Constructor can't have get/set modifier");
    }
    node.kind = isConstructor ? "constructor" : kind;
    this.parseClassMethod(node, isGenerator, isAsync, allowsDirectSuper);
  } else {
    this.parseClassField(node);
  }
  return node;
};
pp$8.isClassElementNameStart = function() {
  return this.type === types$1.name || this.type === types$1.privateId || this.type === types$1.num || this.type === types$1.string || this.type === types$1.bracketL || this.type.keyword;
};
pp$8.parseClassElementName = function(element) {
  if (this.type === types$1.privateId) {
    if (this.value === "constructor") {
      this.raise(this.start, "Classes can't have an element named '#constructor'");
    }
    element.computed = false;
    element.key = this.parsePrivateIdent();
  } else {
    this.parsePropertyName(element);
  }
};
pp$8.parseClassMethod = function(method, isGenerator, isAsync, allowsDirectSuper) {
  var key = method.key;
  if (method.kind === "constructor") {
    if (isGenerator) {
      this.raise(key.start, "Constructor can't be a generator");
    }
    if (isAsync) {
      this.raise(key.start, "Constructor can't be an async method");
    }
  } else if (method.static && checkKeyName(method, "prototype")) {
    this.raise(key.start, "Classes may not have a static property named prototype");
  }
  var value = method.value = this.parseMethod(isGenerator, isAsync, allowsDirectSuper);
  if (method.kind === "get" && value.params.length !== 0) {
    this.raiseRecoverable(value.start, "getter should have no params");
  }
  if (method.kind === "set" && value.params.length !== 1) {
    this.raiseRecoverable(value.start, "setter should have exactly one param");
  }
  if (method.kind === "set" && value.params[0].type === "RestElement") {
    this.raiseRecoverable(value.params[0].start, "Setter cannot use rest params");
  }
  return this.finishNode(method, "MethodDefinition");
};
pp$8.parseClassField = function(field) {
  if (checkKeyName(field, "constructor")) {
    this.raise(field.key.start, "Classes can't have a field named 'constructor'");
  } else if (field.static && checkKeyName(field, "prototype")) {
    this.raise(field.key.start, "Classes can't have a static field named 'prototype'");
  }
  if (this.eat(types$1.eq)) {
    this.enterScope(SCOPE_CLASS_FIELD_INIT | SCOPE_SUPER);
    field.value = this.parseMaybeAssign();
    this.exitScope();
  } else {
    field.value = null;
  }
  this.semicolon();
  return this.finishNode(field, "PropertyDefinition");
};
pp$8.parseClassStaticBlock = function(node) {
  node.body = [];
  var oldLabels = this.labels;
  this.labels = [];
  this.enterScope(SCOPE_CLASS_STATIC_BLOCK | SCOPE_SUPER);
  while (this.type !== types$1.braceR) {
    var stmt = this.parseStatement(null);
    node.body.push(stmt);
  }
  this.next();
  this.exitScope();
  this.labels = oldLabels;
  return this.finishNode(node, "StaticBlock");
};
pp$8.parseClassId = function(node, isStatement) {
  if (this.type === types$1.name) {
    node.id = this.parseIdent();
    if (isStatement) {
      this.checkLValSimple(node.id, BIND_LEXICAL, false);
    }
  } else {
    if (isStatement === true) {
      this.unexpected();
    }
    node.id = null;
  }
};
pp$8.parseClassSuper = function(node) {
  node.superClass = this.eat(types$1._extends) ? this.parseExprSubscripts(null, false) : null;
};
pp$8.enterClassBody = function() {
  var element = { declared: /* @__PURE__ */ Object.create(null), used: [] };
  this.privateNameStack.push(element);
  return element.declared;
};
pp$8.exitClassBody = function() {
  var ref2 = this.privateNameStack.pop();
  var declared = ref2.declared;
  var used = ref2.used;
  if (!this.options.checkPrivateFields) {
    return;
  }
  var len = this.privateNameStack.length;
  var parent = len === 0 ? null : this.privateNameStack[len - 1];
  for (var i2 = 0; i2 < used.length; ++i2) {
    var id = used[i2];
    if (!hasOwn(declared, id.name)) {
      if (parent) {
        parent.used.push(id);
      } else {
        this.raiseRecoverable(id.start, "Private field '#" + id.name + "' must be declared in an enclosing class");
      }
    }
  }
};
function isPrivateNameConflicted(privateNameMap, element) {
  var name = element.key.name;
  var curr = privateNameMap[name];
  var next = "true";
  if (element.type === "MethodDefinition" && (element.kind === "get" || element.kind === "set")) {
    next = (element.static ? "s" : "i") + element.kind;
  }
  if (curr === "iget" && next === "iset" || curr === "iset" && next === "iget" || curr === "sget" && next === "sset" || curr === "sset" && next === "sget") {
    privateNameMap[name] = "true";
    return false;
  } else if (!curr) {
    privateNameMap[name] = next;
    return false;
  } else {
    return true;
  }
}
function checkKeyName(node, name) {
  var computed = node.computed;
  var key = node.key;
  return !computed && (key.type === "Identifier" && key.name === name || key.type === "Literal" && key.value === name);
}
pp$8.parseExportAllDeclaration = function(node, exports$1) {
  if (this.options.ecmaVersion >= 11) {
    if (this.eatContextual("as")) {
      node.exported = this.parseModuleExportName();
      this.checkExport(exports$1, node.exported, this.lastTokStart);
    } else {
      node.exported = null;
    }
  }
  this.expectContextual("from");
  if (this.type !== types$1.string) {
    this.unexpected();
  }
  node.source = this.parseExprAtom();
  if (this.options.ecmaVersion >= 16) {
    node.attributes = this.parseWithClause();
  }
  this.semicolon();
  return this.finishNode(node, "ExportAllDeclaration");
};
pp$8.parseExport = function(node, exports$1) {
  this.next();
  if (this.eat(types$1.star)) {
    return this.parseExportAllDeclaration(node, exports$1);
  }
  if (this.eat(types$1._default)) {
    this.checkExport(exports$1, "default", this.lastTokStart);
    node.declaration = this.parseExportDefaultDeclaration();
    return this.finishNode(node, "ExportDefaultDeclaration");
  }
  if (this.shouldParseExportStatement()) {
    node.declaration = this.parseExportDeclaration(node);
    if (node.declaration.type === "VariableDeclaration") {
      this.checkVariableExport(exports$1, node.declaration.declarations);
    } else {
      this.checkExport(exports$1, node.declaration.id, node.declaration.id.start);
    }
    node.specifiers = [];
    node.source = null;
    if (this.options.ecmaVersion >= 16) {
      node.attributes = [];
    }
  } else {
    node.declaration = null;
    node.specifiers = this.parseExportSpecifiers(exports$1);
    if (this.eatContextual("from")) {
      if (this.type !== types$1.string) {
        this.unexpected();
      }
      node.source = this.parseExprAtom();
      if (this.options.ecmaVersion >= 16) {
        node.attributes = this.parseWithClause();
      }
    } else {
      for (var i2 = 0, list2 = node.specifiers; i2 < list2.length; i2 += 1) {
        var spec = list2[i2];
        this.checkUnreserved(spec.local);
        this.checkLocalExport(spec.local);
        if (spec.local.type === "Literal") {
          this.raise(spec.local.start, "A string literal cannot be used as an exported binding without `from`.");
        }
      }
      node.source = null;
      if (this.options.ecmaVersion >= 16) {
        node.attributes = [];
      }
    }
    this.semicolon();
  }
  return this.finishNode(node, "ExportNamedDeclaration");
};
pp$8.parseExportDeclaration = function(node) {
  return this.parseStatement(null);
};
pp$8.parseExportDefaultDeclaration = function() {
  var isAsync;
  if (this.type === types$1._function || (isAsync = this.isAsyncFunction())) {
    var fNode = this.startNode();
    this.next();
    if (isAsync) {
      this.next();
    }
    return this.parseFunction(fNode, FUNC_STATEMENT | FUNC_NULLABLE_ID, false, isAsync);
  } else if (this.type === types$1._class) {
    var cNode = this.startNode();
    return this.parseClass(cNode, "nullableID");
  } else {
    var declaration = this.parseMaybeAssign();
    this.semicolon();
    return declaration;
  }
};
pp$8.checkExport = function(exports$1, name, pos) {
  if (!exports$1) {
    return;
  }
  if (typeof name !== "string") {
    name = name.type === "Identifier" ? name.name : name.value;
  }
  if (hasOwn(exports$1, name)) {
    this.raiseRecoverable(pos, "Duplicate export '" + name + "'");
  }
  exports$1[name] = true;
};
pp$8.checkPatternExport = function(exports$1, pat) {
  var type = pat.type;
  if (type === "Identifier") {
    this.checkExport(exports$1, pat, pat.start);
  } else if (type === "ObjectPattern") {
    for (var i2 = 0, list2 = pat.properties; i2 < list2.length; i2 += 1) {
      var prop = list2[i2];
      this.checkPatternExport(exports$1, prop);
    }
  } else if (type === "ArrayPattern") {
    for (var i$1 = 0, list$1 = pat.elements; i$1 < list$1.length; i$1 += 1) {
      var elt = list$1[i$1];
      if (elt) {
        this.checkPatternExport(exports$1, elt);
      }
    }
  } else if (type === "Property") {
    this.checkPatternExport(exports$1, pat.value);
  } else if (type === "AssignmentPattern") {
    this.checkPatternExport(exports$1, pat.left);
  } else if (type === "RestElement") {
    this.checkPatternExport(exports$1, pat.argument);
  }
};
pp$8.checkVariableExport = function(exports$1, decls) {
  if (!exports$1) {
    return;
  }
  for (var i2 = 0, list2 = decls; i2 < list2.length; i2 += 1) {
    var decl = list2[i2];
    this.checkPatternExport(exports$1, decl.id);
  }
};
pp$8.shouldParseExportStatement = function() {
  return this.type.keyword === "var" || this.type.keyword === "const" || this.type.keyword === "class" || this.type.keyword === "function" || this.isLet() || this.isAsyncFunction();
};
pp$8.parseExportSpecifier = function(exports$1) {
  var node = this.startNode();
  node.local = this.parseModuleExportName();
  node.exported = this.eatContextual("as") ? this.parseModuleExportName() : node.local;
  this.checkExport(
    exports$1,
    node.exported,
    node.exported.start
  );
  return this.finishNode(node, "ExportSpecifier");
};
pp$8.parseExportSpecifiers = function(exports$1) {
  var nodes = [], first = true;
  this.expect(types$1.braceL);
  while (!this.eat(types$1.braceR)) {
    if (!first) {
      this.expect(types$1.comma);
      if (this.afterTrailingComma(types$1.braceR)) {
        break;
      }
    } else {
      first = false;
    }
    nodes.push(this.parseExportSpecifier(exports$1));
  }
  return nodes;
};
pp$8.parseImport = function(node) {
  this.next();
  if (this.type === types$1.string) {
    node.specifiers = empty$1;
    node.source = this.parseExprAtom();
  } else {
    node.specifiers = this.parseImportSpecifiers();
    this.expectContextual("from");
    node.source = this.type === types$1.string ? this.parseExprAtom() : this.unexpected();
  }
  if (this.options.ecmaVersion >= 16) {
    node.attributes = this.parseWithClause();
  }
  this.semicolon();
  return this.finishNode(node, "ImportDeclaration");
};
pp$8.parseImportSpecifier = function() {
  var node = this.startNode();
  node.imported = this.parseModuleExportName();
  if (this.eatContextual("as")) {
    node.local = this.parseIdent();
  } else {
    this.checkUnreserved(node.imported);
    node.local = node.imported;
  }
  this.checkLValSimple(node.local, BIND_LEXICAL);
  return this.finishNode(node, "ImportSpecifier");
};
pp$8.parseImportDefaultSpecifier = function() {
  var node = this.startNode();
  node.local = this.parseIdent();
  this.checkLValSimple(node.local, BIND_LEXICAL);
  return this.finishNode(node, "ImportDefaultSpecifier");
};
pp$8.parseImportNamespaceSpecifier = function() {
  var node = this.startNode();
  this.next();
  this.expectContextual("as");
  node.local = this.parseIdent();
  this.checkLValSimple(node.local, BIND_LEXICAL);
  return this.finishNode(node, "ImportNamespaceSpecifier");
};
pp$8.parseImportSpecifiers = function() {
  var nodes = [], first = true;
  if (this.type === types$1.name) {
    nodes.push(this.parseImportDefaultSpecifier());
    if (!this.eat(types$1.comma)) {
      return nodes;
    }
  }
  if (this.type === types$1.star) {
    nodes.push(this.parseImportNamespaceSpecifier());
    return nodes;
  }
  this.expect(types$1.braceL);
  while (!this.eat(types$1.braceR)) {
    if (!first) {
      this.expect(types$1.comma);
      if (this.afterTrailingComma(types$1.braceR)) {
        break;
      }
    } else {
      first = false;
    }
    nodes.push(this.parseImportSpecifier());
  }
  return nodes;
};
pp$8.parseWithClause = function() {
  var nodes = [];
  if (!this.eat(types$1._with)) {
    return nodes;
  }
  this.expect(types$1.braceL);
  var attributeKeys = {};
  var first = true;
  while (!this.eat(types$1.braceR)) {
    if (!first) {
      this.expect(types$1.comma);
      if (this.afterTrailingComma(types$1.braceR)) {
        break;
      }
    } else {
      first = false;
    }
    var attr = this.parseImportAttribute();
    var keyName = attr.key.type === "Identifier" ? attr.key.name : attr.key.value;
    if (hasOwn(attributeKeys, keyName)) {
      this.raiseRecoverable(attr.key.start, "Duplicate attribute key '" + keyName + "'");
    }
    attributeKeys[keyName] = true;
    nodes.push(attr);
  }
  return nodes;
};
pp$8.parseImportAttribute = function() {
  var node = this.startNode();
  node.key = this.type === types$1.string ? this.parseExprAtom() : this.parseIdent(this.options.allowReserved !== "never");
  this.expect(types$1.colon);
  if (this.type !== types$1.string) {
    this.unexpected();
  }
  node.value = this.parseExprAtom();
  return this.finishNode(node, "ImportAttribute");
};
pp$8.parseModuleExportName = function() {
  if (this.options.ecmaVersion >= 13 && this.type === types$1.string) {
    var stringLiteral = this.parseLiteral(this.value);
    if (loneSurrogate.test(stringLiteral.value)) {
      this.raise(stringLiteral.start, "An export name cannot include a lone surrogate.");
    }
    return stringLiteral;
  }
  return this.parseIdent(true);
};
pp$8.adaptDirectivePrologue = function(statements) {
  for (var i2 = 0; i2 < statements.length && this.isDirectiveCandidate(statements[i2]); ++i2) {
    statements[i2].directive = statements[i2].expression.raw.slice(1, -1);
  }
};
pp$8.isDirectiveCandidate = function(statement) {
  return this.options.ecmaVersion >= 5 && statement.type === "ExpressionStatement" && statement.expression.type === "Literal" && typeof statement.expression.value === "string" && // Reject parenthesized strings.
  (this.input[statement.start] === '"' || this.input[statement.start] === "'");
};
var pp$7 = Parser.prototype;
pp$7.toAssignable = function(node, isBinding, refDestructuringErrors) {
  if (this.options.ecmaVersion >= 6 && node) {
    switch (node.type) {
      case "Identifier":
        if (this.inAsync && node.name === "await") {
          this.raise(node.start, "Cannot use 'await' as identifier inside an async function");
        }
        break;
      case "ObjectPattern":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "RestElement":
        break;
      case "ObjectExpression":
        node.type = "ObjectPattern";
        if (refDestructuringErrors) {
          this.checkPatternErrors(refDestructuringErrors, true);
        }
        for (var i2 = 0, list2 = node.properties; i2 < list2.length; i2 += 1) {
          var prop = list2[i2];
          this.toAssignable(prop, isBinding);
          if (prop.type === "RestElement" && (prop.argument.type === "ArrayPattern" || prop.argument.type === "ObjectPattern")) {
            this.raise(prop.argument.start, "Unexpected token");
          }
        }
        break;
      case "Property":
        if (node.kind !== "init") {
          this.raise(node.key.start, "Object pattern can't contain getter or setter");
        }
        this.toAssignable(node.value, isBinding);
        break;
      case "ArrayExpression":
        node.type = "ArrayPattern";
        if (refDestructuringErrors) {
          this.checkPatternErrors(refDestructuringErrors, true);
        }
        this.toAssignableList(node.elements, isBinding);
        break;
      case "SpreadElement":
        node.type = "RestElement";
        this.toAssignable(node.argument, isBinding);
        if (node.argument.type === "AssignmentPattern") {
          this.raise(node.argument.start, "Rest elements cannot have a default value");
        }
        break;
      case "AssignmentExpression":
        if (node.operator !== "=") {
          this.raise(node.left.end, "Only '=' operator can be used for specifying default value.");
        }
        node.type = "AssignmentPattern";
        delete node.operator;
        this.toAssignable(node.left, isBinding);
        break;
      case "ParenthesizedExpression":
        this.toAssignable(node.expression, isBinding, refDestructuringErrors);
        break;
      case "ChainExpression":
        this.raiseRecoverable(node.start, "Optional chaining cannot appear in left-hand side");
        break;
      case "MemberExpression":
        if (!isBinding) {
          break;
        }
      default:
        this.raise(node.start, "Assigning to rvalue");
    }
  } else if (refDestructuringErrors) {
    this.checkPatternErrors(refDestructuringErrors, true);
  }
  return node;
};
pp$7.toAssignableList = function(exprList, isBinding) {
  var end = exprList.length;
  for (var i2 = 0; i2 < end; i2++) {
    var elt = exprList[i2];
    if (elt) {
      this.toAssignable(elt, isBinding);
    }
  }
  if (end) {
    var last = exprList[end - 1];
    if (this.options.ecmaVersion === 6 && isBinding && last && last.type === "RestElement" && last.argument.type !== "Identifier") {
      this.unexpected(last.argument.start);
    }
  }
  return exprList;
};
pp$7.parseSpread = function(refDestructuringErrors) {
  var node = this.startNode();
  this.next();
  node.argument = this.parseMaybeAssign(false, refDestructuringErrors);
  return this.finishNode(node, "SpreadElement");
};
pp$7.parseRestBinding = function() {
  var node = this.startNode();
  this.next();
  if (this.options.ecmaVersion === 6 && this.type !== types$1.name) {
    this.unexpected();
  }
  node.argument = this.parseBindingAtom();
  return this.finishNode(node, "RestElement");
};
pp$7.parseBindingAtom = function() {
  if (this.options.ecmaVersion >= 6) {
    switch (this.type) {
      case types$1.bracketL:
        var node = this.startNode();
        this.next();
        node.elements = this.parseBindingList(types$1.bracketR, true, true);
        return this.finishNode(node, "ArrayPattern");
      case types$1.braceL:
        return this.parseObj(true);
    }
  }
  return this.parseIdent();
};
pp$7.parseBindingList = function(close, allowEmpty, allowTrailingComma, allowModifiers) {
  var elts = [], first = true;
  while (!this.eat(close)) {
    if (first) {
      first = false;
    } else {
      this.expect(types$1.comma);
    }
    if (allowEmpty && this.type === types$1.comma) {
      elts.push(null);
    } else if (allowTrailingComma && this.afterTrailingComma(close)) {
      break;
    } else if (this.type === types$1.ellipsis) {
      var rest = this.parseRestBinding();
      this.parseBindingListItem(rest);
      elts.push(rest);
      if (this.type === types$1.comma) {
        this.raiseRecoverable(this.start, "Comma is not permitted after the rest element");
      }
      this.expect(close);
      break;
    } else {
      elts.push(this.parseAssignableListItem(allowModifiers));
    }
  }
  return elts;
};
pp$7.parseAssignableListItem = function(allowModifiers) {
  var elem = this.parseMaybeDefault(this.start, this.startLoc);
  this.parseBindingListItem(elem);
  return elem;
};
pp$7.parseBindingListItem = function(param) {
  return param;
};
pp$7.parseMaybeDefault = function(startPos, startLoc, left) {
  left = left || this.parseBindingAtom();
  if (this.options.ecmaVersion < 6 || !this.eat(types$1.eq)) {
    return left;
  }
  var node = this.startNodeAt(startPos, startLoc);
  node.left = left;
  node.right = this.parseMaybeAssign();
  return this.finishNode(node, "AssignmentPattern");
};
pp$7.checkLValSimple = function(expr, bindingType, checkClashes) {
  if (bindingType === void 0) bindingType = BIND_NONE;
  var isBind = bindingType !== BIND_NONE;
  switch (expr.type) {
    case "Identifier":
      if (this.strict && this.reservedWordsStrictBind.test(expr.name)) {
        this.raiseRecoverable(expr.start, (isBind ? "Binding " : "Assigning to ") + expr.name + " in strict mode");
      }
      if (isBind) {
        if (bindingType === BIND_LEXICAL && expr.name === "let") {
          this.raiseRecoverable(expr.start, "let is disallowed as a lexically bound name");
        }
        if (checkClashes) {
          if (hasOwn(checkClashes, expr.name)) {
            this.raiseRecoverable(expr.start, "Argument name clash");
          }
          checkClashes[expr.name] = true;
        }
        if (bindingType !== BIND_OUTSIDE) {
          this.declareName(expr.name, bindingType, expr.start);
        }
      }
      break;
    case "ChainExpression":
      this.raiseRecoverable(expr.start, "Optional chaining cannot appear in left-hand side");
      break;
    case "MemberExpression":
      if (isBind) {
        this.raiseRecoverable(expr.start, "Binding member expression");
      }
      break;
    case "ParenthesizedExpression":
      if (isBind) {
        this.raiseRecoverable(expr.start, "Binding parenthesized expression");
      }
      return this.checkLValSimple(expr.expression, bindingType, checkClashes);
    default:
      this.raise(expr.start, (isBind ? "Binding" : "Assigning to") + " rvalue");
  }
};
pp$7.checkLValPattern = function(expr, bindingType, checkClashes) {
  if (bindingType === void 0) bindingType = BIND_NONE;
  switch (expr.type) {
    case "ObjectPattern":
      for (var i2 = 0, list2 = expr.properties; i2 < list2.length; i2 += 1) {
        var prop = list2[i2];
        this.checkLValInnerPattern(prop, bindingType, checkClashes);
      }
      break;
    case "ArrayPattern":
      for (var i$1 = 0, list$1 = expr.elements; i$1 < list$1.length; i$1 += 1) {
        var elem = list$1[i$1];
        if (elem) {
          this.checkLValInnerPattern(elem, bindingType, checkClashes);
        }
      }
      break;
    default:
      this.checkLValSimple(expr, bindingType, checkClashes);
  }
};
pp$7.checkLValInnerPattern = function(expr, bindingType, checkClashes) {
  if (bindingType === void 0) bindingType = BIND_NONE;
  switch (expr.type) {
    case "Property":
      this.checkLValInnerPattern(expr.value, bindingType, checkClashes);
      break;
    case "AssignmentPattern":
      this.checkLValPattern(expr.left, bindingType, checkClashes);
      break;
    case "RestElement":
      this.checkLValPattern(expr.argument, bindingType, checkClashes);
      break;
    default:
      this.checkLValPattern(expr, bindingType, checkClashes);
  }
};
var TokContext = function TokContext2(token, isExpr2, preserveSpace, override, generator) {
  this.token = token;
  this.isExpr = !!isExpr2;
  this.preserveSpace = !!preserveSpace;
  this.override = override;
  this.generator = !!generator;
};
var types = {
  b_stat: new TokContext("{", false),
  b_expr: new TokContext("{", true),
  b_tmpl: new TokContext("${", false),
  p_stat: new TokContext("(", false),
  p_expr: new TokContext("(", true),
  q_tmpl: new TokContext("`", true, true, function(p) {
    return p.tryReadTemplateToken();
  }),
  f_stat: new TokContext("function", false),
  f_expr: new TokContext("function", true),
  f_expr_gen: new TokContext("function", true, false, null, true),
  f_gen: new TokContext("function", false, false, null, true)
};
var pp$6 = Parser.prototype;
pp$6.initialContext = function() {
  return [types.b_stat];
};
pp$6.curContext = function() {
  return this.context[this.context.length - 1];
};
pp$6.braceIsBlock = function(prevType) {
  var parent = this.curContext();
  if (parent === types.f_expr || parent === types.f_stat) {
    return true;
  }
  if (prevType === types$1.colon && (parent === types.b_stat || parent === types.b_expr)) {
    return !parent.isExpr;
  }
  if (prevType === types$1._return || prevType === types$1.name && this.exprAllowed) {
    return lineBreak.test(this.input.slice(this.lastTokEnd, this.start));
  }
  if (prevType === types$1._else || prevType === types$1.semi || prevType === types$1.eof || prevType === types$1.parenR || prevType === types$1.arrow) {
    return true;
  }
  if (prevType === types$1.braceL) {
    return parent === types.b_stat;
  }
  if (prevType === types$1._var || prevType === types$1._const || prevType === types$1.name) {
    return false;
  }
  return !this.exprAllowed;
};
pp$6.inGeneratorContext = function() {
  for (var i2 = this.context.length - 1; i2 >= 1; i2--) {
    var context = this.context[i2];
    if (context.token === "function") {
      return context.generator;
    }
  }
  return false;
};
pp$6.updateContext = function(prevType) {
  var update, type = this.type;
  if (type.keyword && prevType === types$1.dot) {
    this.exprAllowed = false;
  } else if (update = type.updateContext) {
    update.call(this, prevType);
  } else {
    this.exprAllowed = type.beforeExpr;
  }
};
pp$6.overrideContext = function(tokenCtx) {
  if (this.curContext() !== tokenCtx) {
    this.context[this.context.length - 1] = tokenCtx;
  }
};
types$1.parenR.updateContext = types$1.braceR.updateContext = function() {
  if (this.context.length === 1) {
    this.exprAllowed = true;
    return;
  }
  var out2 = this.context.pop();
  if (out2 === types.b_stat && this.curContext().token === "function") {
    out2 = this.context.pop();
  }
  this.exprAllowed = !out2.isExpr;
};
types$1.braceL.updateContext = function(prevType) {
  this.context.push(this.braceIsBlock(prevType) ? types.b_stat : types.b_expr);
  this.exprAllowed = true;
};
types$1.dollarBraceL.updateContext = function() {
  this.context.push(types.b_tmpl);
  this.exprAllowed = true;
};
types$1.parenL.updateContext = function(prevType) {
  var statementParens = prevType === types$1._if || prevType === types$1._for || prevType === types$1._with || prevType === types$1._while;
  this.context.push(statementParens ? types.p_stat : types.p_expr);
  this.exprAllowed = true;
};
types$1.incDec.updateContext = function() {
};
types$1._function.updateContext = types$1._class.updateContext = function(prevType) {
  if (prevType.beforeExpr && prevType !== types$1._else && !(prevType === types$1.semi && this.curContext() !== types.p_stat) && !(prevType === types$1._return && lineBreak.test(this.input.slice(this.lastTokEnd, this.start))) && !((prevType === types$1.colon || prevType === types$1.braceL) && this.curContext() === types.b_stat)) {
    this.context.push(types.f_expr);
  } else {
    this.context.push(types.f_stat);
  }
  this.exprAllowed = false;
};
types$1.colon.updateContext = function() {
  if (this.curContext().token === "function") {
    this.context.pop();
  }
  this.exprAllowed = true;
};
types$1.backQuote.updateContext = function() {
  if (this.curContext() === types.q_tmpl) {
    this.context.pop();
  } else {
    this.context.push(types.q_tmpl);
  }
  this.exprAllowed = false;
};
types$1.star.updateContext = function(prevType) {
  if (prevType === types$1._function) {
    var index = this.context.length - 1;
    if (this.context[index] === types.f_expr) {
      this.context[index] = types.f_expr_gen;
    } else {
      this.context[index] = types.f_gen;
    }
  }
  this.exprAllowed = true;
};
types$1.name.updateContext = function(prevType) {
  var allowed = false;
  if (this.options.ecmaVersion >= 6 && prevType !== types$1.dot) {
    if (this.value === "of" && !this.exprAllowed || this.value === "yield" && this.inGeneratorContext()) {
      allowed = true;
    }
  }
  this.exprAllowed = allowed;
};
var pp$5 = Parser.prototype;
pp$5.checkPropClash = function(prop, propHash, refDestructuringErrors) {
  if (this.options.ecmaVersion >= 9 && prop.type === "SpreadElement") {
    return;
  }
  if (this.options.ecmaVersion >= 6 && (prop.computed || prop.method || prop.shorthand)) {
    return;
  }
  var key = prop.key;
  var name;
  switch (key.type) {
    case "Identifier":
      name = key.name;
      break;
    case "Literal":
      name = String(key.value);
      break;
    default:
      return;
  }
  var kind = prop.kind;
  if (this.options.ecmaVersion >= 6) {
    if (name === "__proto__" && kind === "init") {
      if (propHash.proto) {
        if (refDestructuringErrors) {
          if (refDestructuringErrors.doubleProto < 0) {
            refDestructuringErrors.doubleProto = key.start;
          }
        } else {
          this.raiseRecoverable(key.start, "Redefinition of __proto__ property");
        }
      }
      propHash.proto = true;
    }
    return;
  }
  name = "$" + name;
  var other = propHash[name];
  if (other) {
    var redefinition;
    if (kind === "init") {
      redefinition = this.strict && other.init || other.get || other.set;
    } else {
      redefinition = other.init || other[kind];
    }
    if (redefinition) {
      this.raiseRecoverable(key.start, "Redefinition of property");
    }
  } else {
    other = propHash[name] = {
      init: false,
      get: false,
      set: false
    };
  }
  other[kind] = true;
};
pp$5.parseExpression = function(forInit, refDestructuringErrors) {
  var this$1$1 = this;
  return this.catchStackOverflow(function() {
    var startPos = this$1$1.start, startLoc = this$1$1.startLoc;
    var expr = this$1$1.parseMaybeAssign(forInit, refDestructuringErrors);
    if (this$1$1.type === types$1.comma) {
      var node = this$1$1.startNodeAt(startPos, startLoc);
      node.expressions = [expr];
      while (this$1$1.eat(types$1.comma)) {
        node.expressions.push(this$1$1.parseMaybeAssign(forInit, refDestructuringErrors));
      }
      return this$1$1.finishNode(node, "SequenceExpression");
    }
    return expr;
  });
};
pp$5.parseMaybeAssign = function(forInit, refDestructuringErrors, afterLeftParse) {
  if (this.isContextual("yield")) {
    if (this.inGenerator) {
      return this.parseYield(forInit);
    } else {
      this.exprAllowed = false;
    }
  }
  var ownDestructuringErrors = false, oldParenAssign = -1, oldTrailingComma = -1, oldDoubleProto = -1;
  if (refDestructuringErrors) {
    oldParenAssign = refDestructuringErrors.parenthesizedAssign;
    oldTrailingComma = refDestructuringErrors.trailingComma;
    oldDoubleProto = refDestructuringErrors.doubleProto;
    refDestructuringErrors.parenthesizedAssign = refDestructuringErrors.trailingComma = -1;
  } else {
    refDestructuringErrors = new DestructuringErrors();
    ownDestructuringErrors = true;
  }
  var startPos = this.start, startLoc = this.startLoc;
  if (this.type === types$1.parenL || this.type === types$1.name) {
    this.potentialArrowAt = this.start;
    this.potentialArrowInForAwait = forInit === "await";
  }
  var left = this.parseMaybeConditional(forInit, refDestructuringErrors);
  if (afterLeftParse) {
    left = afterLeftParse.call(this, left, startPos, startLoc);
  }
  if (this.type.isAssign) {
    var node = this.startNodeAt(startPos, startLoc);
    node.operator = this.value;
    if (this.type === types$1.eq) {
      left = this.toAssignable(left, false, refDestructuringErrors);
    }
    if (!ownDestructuringErrors) {
      refDestructuringErrors.parenthesizedAssign = refDestructuringErrors.trailingComma = -1;
      if (refDestructuringErrors.shorthandAssign >= left.start) {
        refDestructuringErrors.shorthandAssign = -1;
      }
      if (refDestructuringErrors.doubleProto >= left.start) {
        refDestructuringErrors.doubleProto = -1;
      }
    }
    if (this.type === types$1.eq) {
      this.checkLValPattern(left);
    } else {
      this.checkLValSimple(left);
    }
    node.left = left;
    this.next();
    node.right = this.parseMaybeAssign(forInit);
    if (oldDoubleProto > -1) {
      refDestructuringErrors.doubleProto = oldDoubleProto;
    }
    return this.finishNode(node, "AssignmentExpression");
  } else {
    if (ownDestructuringErrors) {
      this.checkExpressionErrors(refDestructuringErrors, true);
    }
  }
  if (oldParenAssign > -1) {
    refDestructuringErrors.parenthesizedAssign = oldParenAssign;
  }
  if (oldTrailingComma > -1) {
    refDestructuringErrors.trailingComma = oldTrailingComma;
  }
  return left;
};
pp$5.parseMaybeConditional = function(forInit, refDestructuringErrors) {
  var startPos = this.start, startLoc = this.startLoc;
  var expr = this.parseExprOps(forInit, refDestructuringErrors);
  if (this.checkExpressionErrors(refDestructuringErrors)) {
    return expr;
  }
  if (!(expr.type === "ArrowFunctionExpression" && expr.start === startPos) && this.eat(types$1.question)) {
    var node = this.startNodeAt(startPos, startLoc);
    node.test = expr;
    node.consequent = this.parseMaybeAssign();
    this.expect(types$1.colon);
    node.alternate = this.parseMaybeAssign(forInit);
    return this.finishNode(node, "ConditionalExpression");
  }
  return expr;
};
pp$5.parseExprOps = function(forInit, refDestructuringErrors) {
  var startPos = this.start, startLoc = this.startLoc;
  var expr = this.parseMaybeUnary(refDestructuringErrors, false, false, forInit);
  if (this.checkExpressionErrors(refDestructuringErrors)) {
    return expr;
  }
  return expr.start === startPos && expr.type === "ArrowFunctionExpression" ? expr : this.parseExprOp(expr, startPos, startLoc, -1, forInit);
};
pp$5.parseExprOp = function(left, leftStartPos, leftStartLoc, minPrec, forInit) {
  var prec = this.type.binop;
  if (prec != null && (!forInit || this.type !== types$1._in)) {
    if (prec > minPrec) {
      var logical = this.type === types$1.logicalOR || this.type === types$1.logicalAND;
      var coalesce = this.type === types$1.coalesce;
      if (coalesce) {
        prec = types$1.logicalAND.binop;
      }
      var op = this.value;
      this.next();
      var startPos = this.start, startLoc = this.startLoc;
      var right = this.parseExprOp(this.parseMaybeUnary(null, false, false, forInit), startPos, startLoc, prec, forInit);
      var node = this.buildBinary(leftStartPos, leftStartLoc, left, right, op, logical || coalesce);
      if (logical && this.type === types$1.coalesce || coalesce && (this.type === types$1.logicalOR || this.type === types$1.logicalAND)) {
        this.raiseRecoverable(this.start, "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses");
      }
      return this.parseExprOp(node, leftStartPos, leftStartLoc, minPrec, forInit);
    }
  }
  return left;
};
pp$5.buildBinary = function(startPos, startLoc, left, right, op, logical) {
  if (right.type === "PrivateIdentifier") {
    this.raise(right.start, "Private identifier can only be left side of binary expression");
  }
  var node = this.startNodeAt(startPos, startLoc);
  node.left = left;
  node.operator = op;
  node.right = right;
  return this.finishNode(node, logical ? "LogicalExpression" : "BinaryExpression");
};
pp$5.parseMaybeUnary = function(refDestructuringErrors, sawUnary, incDec, forInit) {
  var startPos = this.start, startLoc = this.startLoc, expr;
  if (this.isContextual("await") && this.canAwait) {
    expr = this.parseAwait(forInit);
    sawUnary = true;
  } else if (this.type.prefix) {
    var node = this.startNode(), update = this.type === types$1.incDec;
    node.operator = this.value;
    node.prefix = true;
    this.next();
    node.argument = this.parseMaybeUnary(null, true, update, forInit);
    this.checkExpressionErrors(refDestructuringErrors, true);
    if (update) {
      this.checkLValSimple(node.argument);
    } else if (this.strict && node.operator === "delete" && isLocalVariableAccess(node.argument)) {
      this.raiseRecoverable(node.start, "Deleting local variable in strict mode");
    } else if (node.operator === "delete" && isPrivateFieldAccess(node.argument)) {
      this.raiseRecoverable(node.start, "Private fields can not be deleted");
    } else {
      sawUnary = true;
    }
    expr = this.finishNode(node, update ? "UpdateExpression" : "UnaryExpression");
  } else if (!sawUnary && this.type === types$1.privateId) {
    if ((forInit || this.privateNameStack.length === 0) && this.options.checkPrivateFields) {
      this.unexpected();
    }
    expr = this.parsePrivateIdent();
    if (this.type !== types$1._in) {
      this.unexpected();
    }
  } else {
    expr = this.parseExprSubscripts(refDestructuringErrors, forInit);
    if (this.checkExpressionErrors(refDestructuringErrors)) {
      return expr;
    }
    while (this.type.postfix && !this.canInsertSemicolon()) {
      var node$1 = this.startNodeAt(startPos, startLoc);
      node$1.operator = this.value;
      node$1.prefix = false;
      node$1.argument = expr;
      this.checkLValSimple(expr);
      this.next();
      expr = this.finishNode(node$1, "UpdateExpression");
    }
  }
  if (!incDec && !(expr.type === "ArrowFunctionExpression" && expr.start === startPos) && this.eat(types$1.starstar)) {
    if (sawUnary) {
      this.unexpected(this.lastTokStart);
    } else {
      return this.buildBinary(startPos, startLoc, expr, this.parseMaybeUnary(null, false, false, forInit), "**", false);
    }
  } else {
    return expr;
  }
};
function isLocalVariableAccess(node) {
  return node.type === "Identifier" || node.type === "ParenthesizedExpression" && isLocalVariableAccess(node.expression);
}
function isPrivateFieldAccess(node) {
  return node.type === "MemberExpression" && node.property.type === "PrivateIdentifier" || node.type === "ChainExpression" && isPrivateFieldAccess(node.expression) || node.type === "ParenthesizedExpression" && isPrivateFieldAccess(node.expression);
}
pp$5.parseExprSubscripts = function(refDestructuringErrors, forInit) {
  var startPos = this.start, startLoc = this.startLoc;
  var oldDoubleProto = -1, oldShorthandAssign = -1;
  if (refDestructuringErrors) {
    oldDoubleProto = refDestructuringErrors.doubleProto;
    oldShorthandAssign = refDestructuringErrors.shorthandAssign;
    refDestructuringErrors.doubleProto = refDestructuringErrors.shorthandAssign = -1;
  }
  var expr = this.parseExprAtom(refDestructuringErrors, forInit);
  if (expr.type === "ArrowFunctionExpression" && this.input.slice(this.lastTokStart, this.lastTokEnd) !== ")") {
    return expr;
  }
  var result = this.parseSubscripts(expr, startPos, startLoc, false, forInit);
  if (refDestructuringErrors) {
    if (result.end > expr.end) {
      this.checkExpressionErrors(refDestructuringErrors, true);
      if (refDestructuringErrors.parenthesizedAssign >= result.start) {
        refDestructuringErrors.parenthesizedAssign = -1;
      }
      if (refDestructuringErrors.parenthesizedBind >= result.start) {
        refDestructuringErrors.parenthesizedBind = -1;
      }
      if (refDestructuringErrors.trailingComma >= result.start) {
        refDestructuringErrors.trailingComma = -1;
      }
    }
    if (oldDoubleProto > -1) {
      refDestructuringErrors.doubleProto = oldDoubleProto;
    }
    if (oldShorthandAssign > -1) {
      refDestructuringErrors.shorthandAssign = oldShorthandAssign;
    }
  }
  return result;
};
pp$5.parseSubscripts = function(base2, startPos, startLoc, noCalls, forInit) {
  var maybeAsyncArrow = this.options.ecmaVersion >= 8 && base2.type === "Identifier" && base2.name === "async" && this.lastTokEnd === base2.end && !this.canInsertSemicolon() && base2.end - base2.start === 5 && this.potentialArrowAt === base2.start;
  var optionalChained = false;
  while (true) {
    var element = this.parseSubscript(base2, startPos, startLoc, noCalls, maybeAsyncArrow, optionalChained, forInit);
    if (element.optional) {
      optionalChained = true;
    }
    if (element.end === base2.end || element.type === "ArrowFunctionExpression") {
      if (optionalChained) {
        var chainNode = this.startNodeAt(startPos, startLoc);
        chainNode.expression = element;
        element = this.finishNode(chainNode, "ChainExpression");
      }
      return element;
    }
    base2 = element;
    maybeAsyncArrow = false;
  }
};
pp$5.shouldParseAsyncArrow = function() {
  return !this.canInsertSemicolon() && this.eat(types$1.arrow);
};
pp$5.parseSubscriptAsyncArrow = function(startPos, startLoc, exprList, forInit) {
  return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), exprList, true, forInit);
};
pp$5.parseSubscript = function(base2, startPos, startLoc, noCalls, maybeAsyncArrow, optionalChained, forInit) {
  var optionalSupported = this.options.ecmaVersion >= 11;
  var optional = optionalSupported && this.eat(types$1.questionDot);
  if (noCalls && optional) {
    this.raise(this.lastTokStart, "Optional chaining cannot appear in the callee of new expressions");
  }
  var computed = this.eat(types$1.bracketL);
  if (computed || optional && this.type !== types$1.parenL && this.type !== types$1.backQuote || this.eat(types$1.dot)) {
    var node = this.startNodeAt(startPos, startLoc);
    node.object = base2;
    if (computed) {
      node.property = this.parseExpression();
      this.expect(types$1.bracketR);
    } else if (this.type === types$1.privateId && base2.type !== "Super") {
      node.property = this.parsePrivateIdent();
    } else {
      node.property = this.parseIdent(this.options.allowReserved !== "never");
    }
    node.computed = !!computed;
    if (optionalSupported) {
      node.optional = optional;
    }
    base2 = this.finishNode(node, "MemberExpression");
  } else if (!noCalls && this.eat(types$1.parenL)) {
    var refDestructuringErrors = new DestructuringErrors(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;
    var exprList = this.parseExprList(types$1.parenR, this.options.ecmaVersion >= 8, false, refDestructuringErrors);
    if (maybeAsyncArrow && !optional && this.shouldParseAsyncArrow()) {
      this.checkPatternErrors(refDestructuringErrors, false);
      this.checkYieldAwaitInDefaultParams();
      if (this.awaitIdentPos > 0) {
        this.raise(this.awaitIdentPos, "Cannot use 'await' as identifier inside an async function");
      }
      this.yieldPos = oldYieldPos;
      this.awaitPos = oldAwaitPos;
      this.awaitIdentPos = oldAwaitIdentPos;
      return this.parseSubscriptAsyncArrow(startPos, startLoc, exprList, forInit);
    }
    this.checkExpressionErrors(refDestructuringErrors, true);
    this.yieldPos = oldYieldPos || this.yieldPos;
    this.awaitPos = oldAwaitPos || this.awaitPos;
    this.awaitIdentPos = oldAwaitIdentPos || this.awaitIdentPos;
    var node$1 = this.startNodeAt(startPos, startLoc);
    node$1.callee = base2;
    node$1.arguments = exprList;
    if (optionalSupported) {
      node$1.optional = optional;
    }
    base2 = this.finishNode(node$1, "CallExpression");
  } else if (this.type === types$1.backQuote) {
    if (optional || optionalChained) {
      this.raise(this.start, "Optional chaining cannot appear in the tag of tagged template expressions");
    }
    var node$2 = this.startNodeAt(startPos, startLoc);
    node$2.tag = base2;
    node$2.quasi = this.parseTemplate({ isTagged: true });
    base2 = this.finishNode(node$2, "TaggedTemplateExpression");
  }
  return base2;
};
pp$5.parseExprAtom = function(refDestructuringErrors, forInit, forNew) {
  if (this.type === types$1.slash) {
    this.readRegexp();
  }
  var node, canBeArrow = this.potentialArrowAt === this.start;
  switch (this.type) {
    case types$1._super:
      if (!this.allowSuper) {
        this.raise(this.start, "'super' keyword outside a method");
      }
      node = this.startNode();
      this.next();
      if (this.type === types$1.parenL && !this.allowDirectSuper) {
        this.raise(node.start, "super() call outside constructor of a subclass");
      }
      if (this.type !== types$1.dot && this.type !== types$1.bracketL && this.type !== types$1.parenL) {
        this.unexpected();
      }
      return this.finishNode(node, "Super");
    case types$1._this:
      node = this.startNode();
      this.next();
      return this.finishNode(node, "ThisExpression");
    case types$1.name:
      var startPos = this.start, startLoc = this.startLoc, containsEsc = this.containsEsc;
      var id = this.parseIdent(false);
      if (this.options.ecmaVersion >= 8 && !containsEsc && id.name === "async" && !this.canInsertSemicolon() && this.eat(types$1._function)) {
        this.overrideContext(types.f_expr);
        return this.parseFunction(this.startNodeAt(startPos, startLoc), 0, false, true, forInit);
      }
      if (canBeArrow && !this.canInsertSemicolon()) {
        if (this.eat(types$1.arrow)) {
          return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), [id], false, forInit);
        }
        if (this.options.ecmaVersion >= 8 && id.name === "async" && this.type === types$1.name && !containsEsc && (!this.potentialArrowInForAwait || this.value !== "of" || this.containsEsc)) {
          id = this.parseIdent(false);
          if (this.canInsertSemicolon() || !this.eat(types$1.arrow)) {
            this.unexpected();
          }
          return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), [id], true, forInit);
        }
      }
      return id;
    case types$1.regexp:
      var value = this.value;
      node = this.parseLiteral(value.value);
      node.regex = { pattern: value.pattern, flags: value.flags };
      return node;
    case types$1.num:
    case types$1.string:
      return this.parseLiteral(this.value);
    case types$1._null:
    case types$1._true:
    case types$1._false:
      node = this.startNode();
      node.value = this.type === types$1._null ? null : this.type === types$1._true;
      node.raw = this.type.keyword;
      this.next();
      return this.finishNode(node, "Literal");
    case types$1.parenL:
      var start = this.start, expr = this.parseParenAndDistinguishExpression(canBeArrow, forInit);
      if (refDestructuringErrors) {
        if (refDestructuringErrors.parenthesizedAssign < 0 && !this.isSimpleAssignTarget(expr)) {
          refDestructuringErrors.parenthesizedAssign = start;
        }
        if (refDestructuringErrors.parenthesizedBind < 0) {
          refDestructuringErrors.parenthesizedBind = start;
        }
      }
      return expr;
    case types$1.bracketL:
      node = this.startNode();
      this.next();
      node.elements = this.parseExprList(types$1.bracketR, true, true, refDestructuringErrors);
      return this.finishNode(node, "ArrayExpression");
    case types$1.braceL:
      this.overrideContext(types.b_expr);
      return this.parseObj(false, refDestructuringErrors);
    case types$1._function:
      node = this.startNode();
      this.next();
      return this.parseFunction(node, 0);
    case types$1._class:
      return this.parseClass(this.startNode(), false);
    case types$1._new:
      return this.parseNew();
    case types$1.backQuote:
      return this.parseTemplate();
    case types$1._import:
      if (this.options.ecmaVersion >= 11) {
        return this.parseExprImport(forNew);
      } else {
        return this.unexpected();
      }
    default:
      return this.parseExprAtomDefault();
  }
};
pp$5.parseExprAtomDefault = function() {
  this.unexpected();
};
pp$5.parseExprImport = function(forNew) {
  var node = this.startNode();
  if (this.containsEsc) {
    this.raiseRecoverable(this.start, "Escape sequence in keyword import");
  }
  this.next();
  if (this.type === types$1.parenL && !forNew) {
    return this.parseDynamicImport(node);
  } else if (this.type === types$1.dot) {
    var meta = this.startNodeAt(node.start, node.loc && node.loc.start);
    meta.name = "import";
    node.meta = this.finishNode(meta, "Identifier");
    return this.parseImportMeta(node);
  } else {
    this.unexpected();
  }
};
pp$5.parseDynamicImport = function(node) {
  this.next();
  node.source = this.parseMaybeAssign();
  if (this.options.ecmaVersion >= 16) {
    if (!this.eat(types$1.parenR)) {
      this.expect(types$1.comma);
      if (!this.afterTrailingComma(types$1.parenR)) {
        node.options = this.parseMaybeAssign();
        if (!this.eat(types$1.parenR)) {
          this.expect(types$1.comma);
          if (!this.afterTrailingComma(types$1.parenR)) {
            this.unexpected();
          }
        }
      } else {
        node.options = null;
      }
    } else {
      node.options = null;
    }
  } else {
    if (!this.eat(types$1.parenR)) {
      var errorPos = this.start;
      if (this.eat(types$1.comma) && this.eat(types$1.parenR)) {
        this.raiseRecoverable(errorPos, "Trailing comma is not allowed in import()");
      } else {
        this.unexpected(errorPos);
      }
    }
  }
  return this.finishNode(node, "ImportExpression");
};
pp$5.parseImportMeta = function(node) {
  this.next();
  var containsEsc = this.containsEsc;
  node.property = this.parseIdent(true);
  if (node.property.name !== "meta") {
    this.raiseRecoverable(node.property.start, "The only valid meta property for import is 'import.meta'");
  }
  if (containsEsc) {
    this.raiseRecoverable(node.start, "'import.meta' must not contain escaped characters");
  }
  if (this.options.sourceType !== "module" && !this.options.allowImportExportEverywhere) {
    this.raiseRecoverable(node.start, "Cannot use 'import.meta' outside a module");
  }
  return this.finishNode(node, "MetaProperty");
};
pp$5.parseLiteral = function(value) {
  var node = this.startNode();
  node.value = value;
  node.raw = this.input.slice(this.start, this.end);
  if (node.raw.charCodeAt(node.raw.length - 1) === 110) {
    node.bigint = node.value != null ? node.value.toString() : node.raw.slice(0, -1).replace(/_/g, "");
  }
  this.next();
  return this.finishNode(node, "Literal");
};
pp$5.parseParenExpression = function() {
  this.expect(types$1.parenL);
  var val = this.parseExpression();
  this.expect(types$1.parenR);
  return val;
};
pp$5.shouldParseArrow = function(exprList) {
  return !this.canInsertSemicolon();
};
pp$5.parseParenAndDistinguishExpression = function(canBeArrow, forInit) {
  var startPos = this.start, startLoc = this.startLoc, val, allowTrailingComma = this.options.ecmaVersion >= 8;
  if (this.options.ecmaVersion >= 6) {
    this.next();
    var innerStartPos = this.start, innerStartLoc = this.startLoc;
    var exprList = [], first = true, lastIsComma = false;
    var refDestructuringErrors = new DestructuringErrors(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, spreadStart;
    this.yieldPos = 0;
    this.awaitPos = 0;
    while (this.type !== types$1.parenR) {
      first ? first = false : this.expect(types$1.comma);
      if (allowTrailingComma && this.afterTrailingComma(types$1.parenR, true)) {
        lastIsComma = true;
        break;
      } else if (this.type === types$1.ellipsis) {
        spreadStart = this.start;
        exprList.push(this.parseParenItem(this.parseRestBinding()));
        if (this.type === types$1.comma) {
          this.raiseRecoverable(
            this.start,
            "Comma is not permitted after the rest element"
          );
        }
        break;
      } else {
        exprList.push(this.parseMaybeAssign(false, refDestructuringErrors, this.parseParenItem));
      }
    }
    var innerEndPos = this.lastTokEnd, innerEndLoc = this.lastTokEndLoc;
    this.expect(types$1.parenR);
    if (canBeArrow && this.shouldParseArrow(exprList) && this.eat(types$1.arrow)) {
      this.checkPatternErrors(refDestructuringErrors, false);
      this.checkYieldAwaitInDefaultParams();
      this.yieldPos = oldYieldPos;
      this.awaitPos = oldAwaitPos;
      return this.parseParenArrowList(startPos, startLoc, exprList, forInit);
    }
    if (!exprList.length || lastIsComma) {
      this.unexpected(this.lastTokStart);
    }
    if (spreadStart) {
      this.unexpected(spreadStart);
    }
    this.checkExpressionErrors(refDestructuringErrors, true);
    this.yieldPos = oldYieldPos || this.yieldPos;
    this.awaitPos = oldAwaitPos || this.awaitPos;
    if (exprList.length > 1) {
      val = this.startNodeAt(innerStartPos, innerStartLoc);
      val.expressions = exprList;
      this.finishNodeAt(val, "SequenceExpression", innerEndPos, innerEndLoc);
    } else {
      val = exprList[0];
    }
  } else {
    val = this.parseParenExpression();
  }
  if (this.options.preserveParens) {
    var par = this.startNodeAt(startPos, startLoc);
    par.expression = val;
    return this.finishNode(par, "ParenthesizedExpression");
  } else {
    return val;
  }
};
pp$5.parseParenItem = function(item) {
  return item;
};
pp$5.parseParenArrowList = function(startPos, startLoc, exprList, forInit) {
  return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), exprList, false, forInit);
};
var empty = [];
pp$5.parseNew = function() {
  if (this.containsEsc) {
    this.raiseRecoverable(this.start, "Escape sequence in keyword new");
  }
  var node = this.startNode();
  this.next();
  if (this.options.ecmaVersion >= 6 && this.type === types$1.dot) {
    var meta = this.startNodeAt(node.start, node.loc && node.loc.start);
    meta.name = "new";
    node.meta = this.finishNode(meta, "Identifier");
    this.next();
    var containsEsc = this.containsEsc;
    node.property = this.parseIdent(true);
    if (node.property.name !== "target") {
      this.raiseRecoverable(node.property.start, "The only valid meta property for new is 'new.target'");
    }
    if (containsEsc) {
      this.raiseRecoverable(node.start, "'new.target' must not contain escaped characters");
    }
    if (!this.allowNewDotTarget) {
      this.raiseRecoverable(node.start, "'new.target' can only be used in functions and class static block");
    }
    return this.finishNode(node, "MetaProperty");
  }
  var startPos = this.start, startLoc = this.startLoc;
  node.callee = this.parseSubscripts(this.parseExprAtom(null, false, true), startPos, startLoc, true, false);
  if (node.callee.type === "Super") {
    this.raiseRecoverable(startPos, "Invalid use of 'super'");
  }
  if (this.eat(types$1.parenL)) {
    node.arguments = this.parseExprList(types$1.parenR, this.options.ecmaVersion >= 8, false);
  } else {
    node.arguments = empty;
  }
  return this.finishNode(node, "NewExpression");
};
pp$5.parseTemplateElement = function(ref2) {
  var isTagged = ref2.isTagged;
  var elem = this.startNode();
  if (this.type === types$1.invalidTemplate) {
    if (!isTagged) {
      this.raiseRecoverable(this.start, "Bad escape sequence in untagged template literal");
    }
    elem.value = {
      raw: this.value.replace(/\r\n?/g, "\n"),
      cooked: null
    };
  } else {
    elem.value = {
      raw: this.input.slice(this.start, this.end).replace(/\r\n?/g, "\n"),
      cooked: this.value
    };
  }
  this.next();
  elem.tail = this.type === types$1.backQuote;
  return this.finishNode(elem, "TemplateElement");
};
pp$5.parseTemplate = function(ref2) {
  if (ref2 === void 0) ref2 = {};
  var isTagged = ref2.isTagged;
  if (isTagged === void 0) isTagged = false;
  var node = this.startNode();
  this.next();
  node.expressions = [];
  var curElt = this.parseTemplateElement({ isTagged });
  node.quasis = [curElt];
  while (!curElt.tail) {
    if (this.type === types$1.eof) {
      this.raise(this.pos, "Unterminated template literal");
    }
    this.expect(types$1.dollarBraceL);
    node.expressions.push(this.parseExpression());
    this.expect(types$1.braceR);
    node.quasis.push(curElt = this.parseTemplateElement({ isTagged }));
  }
  this.next();
  return this.finishNode(node, "TemplateLiteral");
};
pp$5.isAsyncProp = function(prop) {
  return !prop.computed && prop.key.type === "Identifier" && prop.key.name === "async" && (this.type === types$1.name || this.type === types$1.num || this.type === types$1.string || this.type === types$1.bracketL || this.type.keyword || this.options.ecmaVersion >= 9 && this.type === types$1.star) && !lineBreak.test(this.input.slice(this.lastTokEnd, this.start));
};
pp$5.parseObj = function(isPattern, refDestructuringErrors) {
  var node = this.startNode(), first = true, propHash = {};
  node.properties = [];
  this.next();
  while (!this.eat(types$1.braceR)) {
    if (!first) {
      this.expect(types$1.comma);
      if (this.options.ecmaVersion >= 5 && this.afterTrailingComma(types$1.braceR)) {
        break;
      }
    } else {
      first = false;
    }
    var prop = this.parseProperty(isPattern, refDestructuringErrors);
    if (!isPattern) {
      this.checkPropClash(prop, propHash, refDestructuringErrors);
    }
    node.properties.push(prop);
  }
  return this.finishNode(node, isPattern ? "ObjectPattern" : "ObjectExpression");
};
pp$5.parseProperty = function(isPattern, refDestructuringErrors) {
  var prop = this.startNode(), isGenerator, isAsync, startPos, startLoc;
  if (this.options.ecmaVersion >= 9 && this.eat(types$1.ellipsis)) {
    if (isPattern) {
      prop.argument = this.parseIdent(false);
      if (this.type === types$1.comma) {
        this.raiseRecoverable(this.start, "Comma is not permitted after the rest element");
      }
      return this.finishNode(prop, "RestElement");
    }
    prop.argument = this.parseMaybeAssign(false, refDestructuringErrors);
    if (this.type === types$1.comma && refDestructuringErrors && refDestructuringErrors.trailingComma < 0) {
      refDestructuringErrors.trailingComma = this.start;
    }
    return this.finishNode(prop, "SpreadElement");
  }
  if (this.options.ecmaVersion >= 6) {
    prop.method = false;
    prop.shorthand = false;
    if (isPattern || refDestructuringErrors) {
      startPos = this.start;
      startLoc = this.startLoc;
    }
    if (!isPattern) {
      isGenerator = this.eat(types$1.star);
    }
  }
  var containsEsc = this.containsEsc;
  this.parsePropertyName(prop);
  if (!isPattern && !containsEsc && this.options.ecmaVersion >= 8 && !isGenerator && this.isAsyncProp(prop)) {
    isAsync = true;
    isGenerator = this.options.ecmaVersion >= 9 && this.eat(types$1.star);
    this.parsePropertyName(prop);
  } else {
    isAsync = false;
  }
  this.parsePropertyValue(prop, isPattern, isGenerator, isAsync, startPos, startLoc, refDestructuringErrors, containsEsc);
  return this.finishNode(prop, "Property");
};
pp$5.parseGetterSetter = function(prop) {
  var kind = prop.key.name;
  this.parsePropertyName(prop);
  prop.value = this.parseMethod(false);
  prop.kind = kind;
  var paramCount = prop.kind === "get" ? 0 : 1;
  if (prop.value.params.length !== paramCount) {
    var start = prop.value.start;
    if (prop.kind === "get") {
      this.raiseRecoverable(start, "getter should have no params");
    } else {
      this.raiseRecoverable(start, "setter should have exactly one param");
    }
  } else {
    if (prop.kind === "set" && prop.value.params[0].type === "RestElement") {
      this.raiseRecoverable(prop.value.params[0].start, "Setter cannot use rest params");
    }
  }
};
pp$5.parsePropertyValue = function(prop, isPattern, isGenerator, isAsync, startPos, startLoc, refDestructuringErrors, containsEsc) {
  if ((isGenerator || isAsync) && this.type === types$1.colon) {
    this.unexpected();
  }
  if (this.eat(types$1.colon)) {
    prop.value = isPattern ? this.parseMaybeDefault(this.start, this.startLoc) : this.parseMaybeAssign(false, refDestructuringErrors);
    prop.kind = "init";
  } else if (this.options.ecmaVersion >= 6 && this.type === types$1.parenL) {
    if (isPattern) {
      this.unexpected();
    }
    prop.method = true;
    prop.value = this.parseMethod(isGenerator, isAsync);
    prop.kind = "init";
  } else if (!isPattern && !containsEsc && this.options.ecmaVersion >= 5 && !prop.computed && prop.key.type === "Identifier" && (prop.key.name === "get" || prop.key.name === "set") && (this.type !== types$1.comma && this.type !== types$1.braceR && this.type !== types$1.eq)) {
    if (isGenerator || isAsync) {
      this.unexpected();
    }
    this.parseGetterSetter(prop);
  } else if (this.options.ecmaVersion >= 6 && !prop.computed && prop.key.type === "Identifier") {
    if (isGenerator || isAsync) {
      this.unexpected();
    }
    this.checkUnreserved(prop.key);
    if (prop.key.name === "await" && !this.awaitIdentPos) {
      this.awaitIdentPos = startPos;
    }
    if (isPattern) {
      prop.value = this.parseMaybeDefault(startPos, startLoc, this.copyNode(prop.key));
    } else if (this.type === types$1.eq && refDestructuringErrors) {
      if (refDestructuringErrors.shorthandAssign < 0) {
        refDestructuringErrors.shorthandAssign = this.start;
      }
      prop.value = this.parseMaybeDefault(startPos, startLoc, this.copyNode(prop.key));
    } else {
      prop.value = this.copyNode(prop.key);
    }
    prop.kind = "init";
    prop.shorthand = true;
  } else {
    this.unexpected();
  }
};
pp$5.parsePropertyName = function(prop) {
  if (this.options.ecmaVersion >= 6) {
    if (this.eat(types$1.bracketL)) {
      prop.computed = true;
      prop.key = this.parseMaybeAssign();
      this.expect(types$1.bracketR);
      return prop.key;
    } else {
      prop.computed = false;
    }
  }
  return prop.key = this.type === types$1.num || this.type === types$1.string ? this.parseExprAtom() : this.parseIdent(this.options.allowReserved !== "never");
};
pp$5.initFunction = function(node) {
  node.id = null;
  if (this.options.ecmaVersion >= 6) {
    node.generator = node.expression = false;
  }
  if (this.options.ecmaVersion >= 8) {
    node.async = false;
  }
};
pp$5.parseMethod = function(isGenerator, isAsync, allowDirectSuper) {
  var node = this.startNode(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
  this.initFunction(node);
  if (this.options.ecmaVersion >= 6) {
    node.generator = isGenerator;
  }
  if (this.options.ecmaVersion >= 8) {
    node.async = !!isAsync;
  }
  this.yieldPos = 0;
  this.awaitPos = 0;
  this.awaitIdentPos = 0;
  this.enterScope(functionFlags(isAsync, node.generator) | SCOPE_SUPER | (allowDirectSuper ? SCOPE_DIRECT_SUPER : 0));
  this.expect(types$1.parenL);
  node.params = this.parseBindingList(types$1.parenR, false, this.options.ecmaVersion >= 8);
  this.checkYieldAwaitInDefaultParams();
  this.parseFunctionBody(node, false, true, false);
  this.yieldPos = oldYieldPos;
  this.awaitPos = oldAwaitPos;
  this.awaitIdentPos = oldAwaitIdentPos;
  return this.finishNode(node, "FunctionExpression");
};
pp$5.parseArrowExpression = function(node, params, isAsync, forInit) {
  var oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
  this.enterScope(functionFlags(isAsync, false) | SCOPE_ARROW);
  this.initFunction(node);
  if (this.options.ecmaVersion >= 8) {
    node.async = !!isAsync;
  }
  this.yieldPos = 0;
  this.awaitPos = 0;
  this.awaitIdentPos = 0;
  node.params = this.toAssignableList(params, true);
  this.parseFunctionBody(node, true, false, forInit);
  this.yieldPos = oldYieldPos;
  this.awaitPos = oldAwaitPos;
  this.awaitIdentPos = oldAwaitIdentPos;
  return this.finishNode(node, "ArrowFunctionExpression");
};
pp$5.parseFunctionBody = function(node, isArrowFunction, isMethod, forInit) {
  var isExpression = isArrowFunction && this.type !== types$1.braceL;
  var oldStrict = this.strict, useStrict = false;
  if (isExpression) {
    node.body = this.parseMaybeAssign(forInit);
    node.expression = true;
    this.checkParams(node, false);
  } else {
    var nonSimple = this.options.ecmaVersion >= 7 && !this.isSimpleParamList(node.params);
    if (!oldStrict || nonSimple) {
      useStrict = this.strictDirective(this.end);
      if (useStrict && nonSimple) {
        this.raiseRecoverable(node.start, "Illegal 'use strict' directive in function with non-simple parameter list");
      }
    }
    var oldLabels = this.labels;
    this.labels = [];
    if (useStrict) {
      this.strict = true;
    }
    this.checkParams(node, !oldStrict && !useStrict && !isArrowFunction && !isMethod && this.isSimpleParamList(node.params));
    if (this.strict && node.id) {
      this.checkLValSimple(node.id, BIND_OUTSIDE);
    }
    node.body = this.parseBlock(false, void 0, useStrict && !oldStrict);
    node.expression = false;
    this.adaptDirectivePrologue(node.body.body);
    this.labels = oldLabels;
  }
  this.exitScope();
};
pp$5.isSimpleParamList = function(params) {
  for (var i2 = 0, list2 = params; i2 < list2.length; i2 += 1) {
    var param = list2[i2];
    if (param.type !== "Identifier") {
      return false;
    }
  }
  return true;
};
pp$5.checkParams = function(node, allowDuplicates) {
  var nameHash = /* @__PURE__ */ Object.create(null);
  for (var i2 = 0, list2 = node.params; i2 < list2.length; i2 += 1) {
    var param = list2[i2];
    this.checkLValInnerPattern(param, BIND_VAR, allowDuplicates ? null : nameHash);
  }
};
pp$5.parseExprList = function(close, allowTrailingComma, allowEmpty, refDestructuringErrors) {
  var elts = [], first = true;
  while (!this.eat(close)) {
    if (!first) {
      this.expect(types$1.comma);
      if (allowTrailingComma && this.afterTrailingComma(close)) {
        break;
      }
    } else {
      first = false;
    }
    var elt = void 0;
    if (allowEmpty && this.type === types$1.comma) {
      elt = null;
    } else if (this.type === types$1.ellipsis) {
      elt = this.parseSpread(refDestructuringErrors);
      if (refDestructuringErrors && this.type === types$1.comma && refDestructuringErrors.trailingComma < 0) {
        refDestructuringErrors.trailingComma = this.start;
      }
    } else {
      elt = this.parseMaybeAssign(false, refDestructuringErrors);
    }
    elts.push(elt);
  }
  return elts;
};
pp$5.checkUnreserved = function(ref2) {
  var start = ref2.start;
  var end = ref2.end;
  var name = ref2.name;
  if (this.inGenerator && name === "yield") {
    this.raiseRecoverable(start, "Cannot use 'yield' as identifier inside a generator");
  }
  if (this.inAsync && name === "await") {
    this.raiseRecoverable(start, "Cannot use 'await' as identifier inside an async function");
  }
  if (!(this.currentThisScope().flags & SCOPE_VAR) && name === "arguments") {
    this.raiseRecoverable(start, "Cannot use 'arguments' in class field initializer");
  }
  if (this.inClassStaticBlock && (name === "arguments" || name === "await")) {
    this.raise(start, "Cannot use " + name + " in class static initialization block");
  }
  if (this.keywords.test(name)) {
    this.raise(start, "Unexpected keyword '" + name + "'");
  }
  if (this.options.ecmaVersion < 6 && this.input.slice(start, end).indexOf("\\") !== -1) {
    return;
  }
  var re = this.strict ? this.reservedWordsStrict : this.reservedWords;
  if (re.test(name)) {
    if (!this.inAsync && name === "await") {
      this.raiseRecoverable(start, "Cannot use keyword 'await' outside an async function");
    }
    this.raiseRecoverable(start, "The keyword '" + name + "' is reserved");
  }
};
pp$5.parseIdent = function(liberal) {
  var node = this.parseIdentNode();
  this.next(!!liberal);
  this.finishNode(node, "Identifier");
  if (!liberal) {
    this.checkUnreserved(node);
    if (node.name === "await" && !this.awaitIdentPos) {
      this.awaitIdentPos = node.start;
    }
  }
  return node;
};
pp$5.parseIdentNode = function() {
  var node = this.startNode();
  if (this.type === types$1.name) {
    node.name = this.value;
  } else if (this.type.keyword) {
    node.name = this.type.keyword;
    if ((node.name === "class" || node.name === "function") && (this.lastTokEnd !== this.lastTokStart + 1 || this.input.charCodeAt(this.lastTokStart) !== 46)) {
      this.context.pop();
    }
    this.type = types$1.name;
  } else {
    this.unexpected();
  }
  return node;
};
pp$5.parsePrivateIdent = function() {
  var node = this.startNode();
  if (this.type === types$1.privateId) {
    node.name = this.value;
  } else {
    this.unexpected();
  }
  this.next();
  this.finishNode(node, "PrivateIdentifier");
  if (this.options.checkPrivateFields) {
    if (this.privateNameStack.length === 0) {
      this.raise(node.start, "Private field '#" + node.name + "' must be declared in an enclosing class");
    } else {
      this.privateNameStack[this.privateNameStack.length - 1].used.push(node);
    }
  }
  return node;
};
pp$5.parseYield = function(forInit) {
  if (!this.yieldPos) {
    this.yieldPos = this.start;
  }
  var node = this.startNode();
  this.next();
  if (this.type === types$1.semi || this.canInsertSemicolon() || this.type !== types$1.star && !this.type.startsExpr) {
    node.delegate = false;
    node.argument = null;
  } else {
    node.delegate = this.eat(types$1.star);
    node.argument = this.parseMaybeAssign(forInit);
  }
  return this.finishNode(node, "YieldExpression");
};
pp$5.parseAwait = function(forInit) {
  if (!this.awaitPos) {
    this.awaitPos = this.start;
  }
  var node = this.startNode();
  this.next();
  node.argument = this.parseMaybeUnary(null, true, false, forInit);
  return this.finishNode(node, "AwaitExpression");
};
var pp$4 = Parser.prototype;
pp$4.raise = function(pos, message) {
  var loc = getLineInfo(this.input, pos);
  message += " (" + loc.line + ":" + loc.column + ")";
  if (this.sourceFile) {
    message += " in " + this.sourceFile;
  }
  var err2 = new SyntaxError(message);
  err2.pos = pos;
  err2.loc = loc;
  err2.raisedAt = this.pos;
  throw err2;
};
pp$4.raiseRecoverable = pp$4.raise;
pp$4.curPosition = function() {
  if (this.options.locations) {
    return new Position(this.curLine, this.pos - this.lineStart);
  }
};
var pp$3 = Parser.prototype;
var Scope = function Scope2(flags) {
  this.flags = flags;
  this.var = [];
  this.lexical = [];
  this.functions = [];
};
pp$3.enterScope = function(flags) {
  this.scopeStack.push(new Scope(flags));
};
pp$3.exitScope = function() {
  this.scopeStack.pop();
};
pp$3.treatFunctionsAsVarInScope = function(scope) {
  return scope.flags & SCOPE_FUNCTION || !this.inModule && scope.flags & SCOPE_TOP;
};
pp$3.declareName = function(name, bindingType, pos) {
  var redeclared = false;
  if (bindingType === BIND_LEXICAL) {
    var scope = this.currentScope();
    redeclared = scope.lexical.indexOf(name) > -1 || scope.functions.indexOf(name) > -1 || scope.var.indexOf(name) > -1;
    scope.lexical.push(name);
    if (this.inModule && scope.flags & SCOPE_TOP) {
      delete this.undefinedExports[name];
    }
  } else if (bindingType === BIND_SIMPLE_CATCH) {
    var scope$1 = this.currentScope();
    scope$1.lexical.push(name);
  } else if (bindingType === BIND_FUNCTION) {
    var scope$2 = this.currentScope();
    if (this.treatFunctionsAsVar) {
      redeclared = scope$2.lexical.indexOf(name) > -1;
    } else {
      redeclared = scope$2.lexical.indexOf(name) > -1 || scope$2.var.indexOf(name) > -1;
    }
    scope$2.functions.push(name);
  } else {
    for (var i2 = this.scopeStack.length - 1; i2 >= 0; --i2) {
      var scope$3 = this.scopeStack[i2];
      if (scope$3.lexical.indexOf(name) > -1 && !(scope$3.flags & SCOPE_SIMPLE_CATCH && scope$3.lexical[0] === name) || !this.treatFunctionsAsVarInScope(scope$3) && scope$3.functions.indexOf(name) > -1) {
        redeclared = true;
        break;
      }
      scope$3.var.push(name);
      if (this.inModule && scope$3.flags & SCOPE_TOP) {
        delete this.undefinedExports[name];
      }
      if (scope$3.flags & SCOPE_VAR) {
        break;
      }
    }
  }
  if (redeclared) {
    this.raiseRecoverable(pos, "Identifier '" + name + "' has already been declared");
  }
};
pp$3.checkLocalExport = function(id) {
  if (this.scopeStack[0].lexical.indexOf(id.name) === -1 && this.scopeStack[0].var.indexOf(id.name) === -1) {
    this.undefinedExports[id.name] = id;
  }
};
pp$3.currentScope = function() {
  return this.scopeStack[this.scopeStack.length - 1];
};
pp$3.currentVarScope = function() {
  for (var i2 = this.scopeStack.length - 1; ; i2--) {
    var scope = this.scopeStack[i2];
    if (scope.flags & (SCOPE_VAR | SCOPE_CLASS_FIELD_INIT | SCOPE_CLASS_STATIC_BLOCK)) {
      return scope;
    }
  }
};
pp$3.currentThisScope = function() {
  for (var i2 = this.scopeStack.length - 1; ; i2--) {
    var scope = this.scopeStack[i2];
    if (scope.flags & (SCOPE_VAR | SCOPE_CLASS_FIELD_INIT | SCOPE_CLASS_STATIC_BLOCK) && !(scope.flags & SCOPE_ARROW)) {
      return scope;
    }
  }
};
var Node = function Node2(parser, pos, loc) {
  this.type = "";
  this.start = pos;
  this.end = 0;
  if (parser.options.locations) {
    this.loc = new SourceLocation(parser, loc);
  }
  if (parser.options.directSourceFile) {
    this.sourceFile = parser.options.directSourceFile;
  }
  if (parser.options.ranges) {
    this.range = [pos, 0];
  }
};
var pp$2 = Parser.prototype;
pp$2.startNode = function() {
  return new Node(this, this.start, this.startLoc);
};
pp$2.startNodeAt = function(pos, loc) {
  return new Node(this, pos, loc);
};
function finishNodeAt(node, type, pos, loc) {
  node.type = type;
  node.end = pos;
  if (this.options.locations) {
    node.loc.end = loc;
  }
  if (this.options.ranges) {
    node.range[1] = pos;
  }
  return node;
}
pp$2.finishNode = function(node, type) {
  return finishNodeAt.call(this, node, type, this.lastTokEnd, this.lastTokEndLoc);
};
pp$2.finishNodeAt = function(node, type, pos, loc) {
  return finishNodeAt.call(this, node, type, pos, loc);
};
pp$2.copyNode = function(node) {
  var newNode = new Node(this, node.start, this.startLoc);
  for (var prop in node) {
    newNode[prop] = node[prop];
  }
  return newNode;
};
var scriptValuesAddedInUnicode = "Berf Beria_Erfe Gara Garay Gukh Gurung_Khema Hrkt Katakana_Or_Hiragana Kawi Kirat_Rai Krai Nag_Mundari Nagm Ol_Onal Onao Sidetic Sidt Sunu Sunuwar Tai_Yo Tayo Todhri Todr Tolong_Siki Tols Tulu_Tigalari Tutg Unknown Zzzz";
var ecma9BinaryProperties = "ASCII ASCII_Hex_Digit AHex Alphabetic Alpha Any Assigned Bidi_Control Bidi_C Bidi_Mirrored Bidi_M Case_Ignorable CI Cased Changes_When_Casefolded CWCF Changes_When_Casemapped CWCM Changes_When_Lowercased CWL Changes_When_NFKC_Casefolded CWKCF Changes_When_Titlecased CWT Changes_When_Uppercased CWU Dash Default_Ignorable_Code_Point DI Deprecated Dep Diacritic Dia Emoji Emoji_Component Emoji_Modifier Emoji_Modifier_Base Emoji_Presentation Extender Ext Grapheme_Base Gr_Base Grapheme_Extend Gr_Ext Hex_Digit Hex IDS_Binary_Operator IDSB IDS_Trinary_Operator IDST ID_Continue IDC ID_Start IDS Ideographic Ideo Join_Control Join_C Logical_Order_Exception LOE Lowercase Lower Math Noncharacter_Code_Point NChar Pattern_Syntax Pat_Syn Pattern_White_Space Pat_WS Quotation_Mark QMark Radical Regional_Indicator RI Sentence_Terminal STerm Soft_Dotted SD Terminal_Punctuation Term Unified_Ideograph UIdeo Uppercase Upper Variation_Selector VS White_Space space XID_Continue XIDC XID_Start XIDS";
var ecma10BinaryProperties = ecma9BinaryProperties + " Extended_Pictographic";
var ecma11BinaryProperties = ecma10BinaryProperties;
var ecma12BinaryProperties = ecma11BinaryProperties + " EBase EComp EMod EPres ExtPict";
var ecma13BinaryProperties = ecma12BinaryProperties;
var ecma14BinaryProperties = ecma13BinaryProperties;
var unicodeBinaryProperties = {
  9: ecma9BinaryProperties,
  10: ecma10BinaryProperties,
  11: ecma11BinaryProperties,
  12: ecma12BinaryProperties,
  13: ecma13BinaryProperties,
  14: ecma14BinaryProperties
};
var ecma14BinaryPropertiesOfStrings = "Basic_Emoji Emoji_Keycap_Sequence RGI_Emoji_Modifier_Sequence RGI_Emoji_Flag_Sequence RGI_Emoji_Tag_Sequence RGI_Emoji_ZWJ_Sequence RGI_Emoji";
var unicodeBinaryPropertiesOfStrings = {
  9: "",
  10: "",
  11: "",
  12: "",
  13: "",
  14: ecma14BinaryPropertiesOfStrings
};
var unicodeGeneralCategoryValues = "Cased_Letter LC Close_Punctuation Pe Connector_Punctuation Pc Control Cc cntrl Currency_Symbol Sc Dash_Punctuation Pd Decimal_Number Nd digit Enclosing_Mark Me Final_Punctuation Pf Format Cf Initial_Punctuation Pi Letter L Letter_Number Nl Line_Separator Zl Lowercase_Letter Ll Mark M Combining_Mark Math_Symbol Sm Modifier_Letter Lm Modifier_Symbol Sk Nonspacing_Mark Mn Number N Open_Punctuation Ps Other C Other_Letter Lo Other_Number No Other_Punctuation Po Other_Symbol So Paragraph_Separator Zp Private_Use Co Punctuation P punct Separator Z Space_Separator Zs Spacing_Mark Mc Surrogate Cs Symbol S Titlecase_Letter Lt Unassigned Cn Uppercase_Letter Lu";
var ecma9ScriptValues = "Adlam Adlm Ahom Anatolian_Hieroglyphs Hluw Arabic Arab Armenian Armn Avestan Avst Balinese Bali Bamum Bamu Bassa_Vah Bass Batak Batk Bengali Beng Bhaiksuki Bhks Bopomofo Bopo Brahmi Brah Braille Brai Buginese Bugi Buhid Buhd Canadian_Aboriginal Cans Carian Cari Caucasian_Albanian Aghb Chakma Cakm Cham Cham Cherokee Cher Common Zyyy Coptic Copt Qaac Cuneiform Xsux Cypriot Cprt Cyrillic Cyrl Deseret Dsrt Devanagari Deva Duployan Dupl Egyptian_Hieroglyphs Egyp Elbasan Elba Ethiopic Ethi Georgian Geor Glagolitic Glag Gothic Goth Grantha Gran Greek Grek Gujarati Gujr Gurmukhi Guru Han Hani Hangul Hang Hanunoo Hano Hatran Hatr Hebrew Hebr Hiragana Hira Imperial_Aramaic Armi Inherited Zinh Qaai Inscriptional_Pahlavi Phli Inscriptional_Parthian Prti Javanese Java Kaithi Kthi Kannada Knda Katakana Kana Kayah_Li Kali Kharoshthi Khar Khmer Khmr Khojki Khoj Khudawadi Sind Lao Laoo Latin Latn Lepcha Lepc Limbu Limb Linear_A Lina Linear_B Linb Lisu Lisu Lycian Lyci Lydian Lydi Mahajani Mahj Malayalam Mlym Mandaic Mand Manichaean Mani Marchen Marc Masaram_Gondi Gonm Meetei_Mayek Mtei Mende_Kikakui Mend Meroitic_Cursive Merc Meroitic_Hieroglyphs Mero Miao Plrd Modi Mongolian Mong Mro Mroo Multani Mult Myanmar Mymr Nabataean Nbat New_Tai_Lue Talu Newa Newa Nko Nkoo Nushu Nshu Ogham Ogam Ol_Chiki Olck Old_Hungarian Hung Old_Italic Ital Old_North_Arabian Narb Old_Permic Perm Old_Persian Xpeo Old_South_Arabian Sarb Old_Turkic Orkh Oriya Orya Osage Osge Osmanya Osma Pahawh_Hmong Hmng Palmyrene Palm Pau_Cin_Hau Pauc Phags_Pa Phag Phoenician Phnx Psalter_Pahlavi Phlp Rejang Rjng Runic Runr Samaritan Samr Saurashtra Saur Sharada Shrd Shavian Shaw Siddham Sidd SignWriting Sgnw Sinhala Sinh Sora_Sompeng Sora Soyombo Soyo Sundanese Sund Syloti_Nagri Sylo Syriac Syrc Tagalog Tglg Tagbanwa Tagb Tai_Le Tale Tai_Tham Lana Tai_Viet Tavt Takri Takr Tamil Taml Tangut Tang Telugu Telu Thaana Thaa Thai Thai Tibetan Tibt Tifinagh Tfng Tirhuta Tirh Ugaritic Ugar Vai Vaii Warang_Citi Wara Yi Yiii Zanabazar_Square Zanb";
var ecma10ScriptValues = ecma9ScriptValues + " Dogra Dogr Gunjala_Gondi Gong Hanifi_Rohingya Rohg Makasar Maka Medefaidrin Medf Old_Sogdian Sogo Sogdian Sogd";
var ecma11ScriptValues = ecma10ScriptValues + " Elymaic Elym Nandinagari Nand Nyiakeng_Puachue_Hmong Hmnp Wancho Wcho";
var ecma12ScriptValues = ecma11ScriptValues + " Chorasmian Chrs Diak Dives_Akuru Khitan_Small_Script Kits Yezi Yezidi";
var ecma13ScriptValues = ecma12ScriptValues + " Cypro_Minoan Cpmn Old_Uyghur Ougr Tangsa Tnsa Toto Vithkuqi Vith";
var ecma14ScriptValues = ecma13ScriptValues + " " + scriptValuesAddedInUnicode;
var unicodeScriptValues = {
  9: ecma9ScriptValues,
  10: ecma10ScriptValues,
  11: ecma11ScriptValues,
  12: ecma12ScriptValues,
  13: ecma13ScriptValues,
  14: ecma14ScriptValues
};
var data = {};
function buildUnicodeData(ecmaVersion2) {
  var d = data[ecmaVersion2] = {
    binary: wordsRegexp(unicodeBinaryProperties[ecmaVersion2] + " " + unicodeGeneralCategoryValues),
    binaryOfStrings: wordsRegexp(unicodeBinaryPropertiesOfStrings[ecmaVersion2]),
    nonBinary: {
      General_Category: wordsRegexp(unicodeGeneralCategoryValues),
      Script: wordsRegexp(unicodeScriptValues[ecmaVersion2])
    }
  };
  d.nonBinary.Script_Extensions = d.nonBinary.Script;
  d.nonBinary.gc = d.nonBinary.General_Category;
  d.nonBinary.sc = d.nonBinary.Script;
  d.nonBinary.scx = d.nonBinary.Script_Extensions;
}
for (i = 0, list = [9, 10, 11, 12, 13, 14]; i < list.length; i += 1) {
  ecmaVersion = list[i];
  buildUnicodeData(ecmaVersion);
}
var ecmaVersion;
var i;
var list;
var pp$1 = Parser.prototype;
var BranchID = function BranchID2(parent, base2) {
  this.parent = parent;
  this.base = base2 || this;
};
BranchID.prototype.separatedFrom = function separatedFrom(alt) {
  for (var self = this; self; self = self.parent) {
    for (var other = alt; other; other = other.parent) {
      if (self.base === other.base && self !== other) {
        return true;
      }
    }
  }
  return false;
};
BranchID.prototype.sibling = function sibling() {
  return new BranchID(this.parent, this.base);
};
var RegExpValidationState = function RegExpValidationState2(parser) {
  this.parser = parser;
  this.validFlags = "gim" + (parser.options.ecmaVersion >= 6 ? "uy" : "") + (parser.options.ecmaVersion >= 9 ? "s" : "") + (parser.options.ecmaVersion >= 13 ? "d" : "") + (parser.options.ecmaVersion >= 15 ? "v" : "");
  this.unicodeProperties = data[parser.options.ecmaVersion >= 14 ? 14 : parser.options.ecmaVersion];
  this.source = "";
  this.flags = "";
  this.start = 0;
  this.switchU = false;
  this.switchV = false;
  this.switchN = false;
  this.pos = 0;
  this.lastIntValue = 0;
  this.lastStringValue = "";
  this.lastAssertionIsQuantifiable = false;
  this.numCapturingParens = 0;
  this.maxBackReference = 0;
  this.groupNames = /* @__PURE__ */ Object.create(null);
  this.backReferenceNames = [];
  this.branchID = null;
};
RegExpValidationState.prototype.reset = function reset(start, pattern, flags) {
  var unicodeSets = flags.indexOf("v") !== -1;
  var unicode = flags.indexOf("u") !== -1;
  this.start = start | 0;
  this.source = pattern + "";
  this.flags = flags;
  if (unicodeSets && this.parser.options.ecmaVersion >= 15) {
    this.switchU = true;
    this.switchV = true;
    this.switchN = true;
  } else {
    this.switchU = unicode && this.parser.options.ecmaVersion >= 6;
    this.switchV = false;
    this.switchN = unicode && this.parser.options.ecmaVersion >= 9;
  }
};
RegExpValidationState.prototype.raise = function raise(message) {
  this.parser.raiseRecoverable(this.start, "Invalid regular expression: /" + this.source + "/: " + message);
};
RegExpValidationState.prototype.at = function at(i2, forceU) {
  if (forceU === void 0) forceU = false;
  var s2 = this.source;
  var l = s2.length;
  if (i2 >= l) {
    return -1;
  }
  var c = s2.charCodeAt(i2);
  if (!(forceU || this.switchU) || c <= 55295 || c >= 57344 || i2 + 1 >= l) {
    return c;
  }
  var next = s2.charCodeAt(i2 + 1);
  return next >= 56320 && next <= 57343 ? (c << 10) + next - 56613888 : c;
};
RegExpValidationState.prototype.nextIndex = function nextIndex(i2, forceU) {
  if (forceU === void 0) forceU = false;
  var s2 = this.source;
  var l = s2.length;
  if (i2 >= l) {
    return l;
  }
  var c = s2.charCodeAt(i2), next;
  if (!(forceU || this.switchU) || c <= 55295 || c >= 57344 || i2 + 1 >= l || (next = s2.charCodeAt(i2 + 1)) < 56320 || next > 57343) {
    return i2 + 1;
  }
  return i2 + 2;
};
RegExpValidationState.prototype.current = function current(forceU) {
  if (forceU === void 0) forceU = false;
  return this.at(this.pos, forceU);
};
RegExpValidationState.prototype.lookahead = function lookahead(forceU) {
  if (forceU === void 0) forceU = false;
  return this.at(this.nextIndex(this.pos, forceU), forceU);
};
RegExpValidationState.prototype.advance = function advance(forceU) {
  if (forceU === void 0) forceU = false;
  this.pos = this.nextIndex(this.pos, forceU);
};
RegExpValidationState.prototype.eat = function eat(ch, forceU) {
  if (forceU === void 0) forceU = false;
  if (this.current(forceU) === ch) {
    this.advance(forceU);
    return true;
  }
  return false;
};
RegExpValidationState.prototype.eatChars = function eatChars(chs, forceU) {
  if (forceU === void 0) forceU = false;
  var pos = this.pos;
  for (var i2 = 0, list2 = chs; i2 < list2.length; i2 += 1) {
    var ch = list2[i2];
    var current2 = this.at(pos, forceU);
    if (current2 === -1 || current2 !== ch) {
      return false;
    }
    pos = this.nextIndex(pos, forceU);
  }
  this.pos = pos;
  return true;
};
pp$1.validateRegExpFlags = function(state) {
  var validFlags = state.validFlags;
  var flags = state.flags;
  var u = false;
  var v = false;
  for (var i2 = 0; i2 < flags.length; i2++) {
    var flag2 = flags.charAt(i2);
    if (validFlags.indexOf(flag2) === -1) {
      this.raise(state.start, "Invalid regular expression flag");
    }
    if (flags.indexOf(flag2, i2 + 1) > -1) {
      this.raise(state.start, "Duplicate regular expression flag");
    }
    if (flag2 === "u") {
      u = true;
    }
    if (flag2 === "v") {
      v = true;
    }
  }
  if (this.options.ecmaVersion >= 15 && u && v) {
    this.raise(state.start, "Invalid regular expression flag");
  }
};
function hasProp(obj) {
  for (var _ in obj) {
    return true;
  }
  return false;
}
pp$1.validateRegExpPattern = function(state) {
  this.regexp_pattern(state);
  if (!state.switchN && this.options.ecmaVersion >= 9 && hasProp(state.groupNames)) {
    state.switchN = true;
    this.regexp_pattern(state);
  }
};
pp$1.regexp_pattern = function(state) {
  state.pos = 0;
  state.lastIntValue = 0;
  state.lastStringValue = "";
  state.lastAssertionIsQuantifiable = false;
  state.numCapturingParens = 0;
  state.maxBackReference = 0;
  state.groupNames = /* @__PURE__ */ Object.create(null);
  state.backReferenceNames.length = 0;
  state.branchID = null;
  this.regexp_disjunction(state);
  if (state.pos !== state.source.length) {
    if (state.eat(
      41
      /* ) */
    )) {
      state.raise("Unmatched ')'");
    }
    if (state.eat(
      93
      /* ] */
    ) || state.eat(
      125
      /* } */
    )) {
      state.raise("Lone quantifier brackets");
    }
  }
  if (state.maxBackReference > state.numCapturingParens) {
    state.raise("Invalid escape");
  }
  for (var i2 = 0, list2 = state.backReferenceNames; i2 < list2.length; i2 += 1) {
    var name = list2[i2];
    if (!state.groupNames[name]) {
      state.raise("Invalid named capture referenced");
    }
  }
};
pp$1.regexp_disjunction = function(state) {
  var trackDisjunction = this.options.ecmaVersion >= 16;
  if (trackDisjunction) {
    state.branchID = new BranchID(state.branchID, null);
  }
  this.regexp_alternative(state);
  while (state.eat(
    124
    /* | */
  )) {
    if (trackDisjunction) {
      state.branchID = state.branchID.sibling();
    }
    this.regexp_alternative(state);
  }
  if (trackDisjunction) {
    state.branchID = state.branchID.parent;
  }
  if (this.regexp_eatQuantifier(state, true)) {
    state.raise("Nothing to repeat");
  }
  if (state.eat(
    123
    /* { */
  )) {
    state.raise("Lone quantifier brackets");
  }
};
pp$1.regexp_alternative = function(state) {
  while (state.pos < state.source.length && this.regexp_eatTerm(state)) {
  }
};
pp$1.regexp_eatTerm = function(state) {
  if (this.regexp_eatAssertion(state)) {
    if (state.lastAssertionIsQuantifiable && this.regexp_eatQuantifier(state)) {
      if (state.switchU) {
        state.raise("Invalid quantifier");
      }
    }
    return true;
  }
  if (state.switchU ? this.regexp_eatAtom(state) : this.regexp_eatExtendedAtom(state)) {
    this.regexp_eatQuantifier(state);
    return true;
  }
  return false;
};
pp$1.regexp_eatAssertion = function(state) {
  var start = state.pos;
  state.lastAssertionIsQuantifiable = false;
  if (state.eat(
    94
    /* ^ */
  ) || state.eat(
    36
    /* $ */
  )) {
    return true;
  }
  if (state.eat(
    92
    /* \ */
  )) {
    if (state.eat(
      66
      /* B */
    ) || state.eat(
      98
      /* b */
    )) {
      return true;
    }
    state.pos = start;
  }
  if (state.eat(
    40
    /* ( */
  ) && state.eat(
    63
    /* ? */
  )) {
    var lookbehind = false;
    if (this.options.ecmaVersion >= 9) {
      lookbehind = state.eat(
        60
        /* < */
      );
    }
    if (state.eat(
      61
      /* = */
    ) || state.eat(
      33
      /* ! */
    )) {
      this.regexp_disjunction(state);
      if (!state.eat(
        41
        /* ) */
      )) {
        state.raise("Unterminated group");
      }
      state.lastAssertionIsQuantifiable = !lookbehind;
      return true;
    }
  }
  state.pos = start;
  return false;
};
pp$1.regexp_eatQuantifier = function(state, noError) {
  if (noError === void 0) noError = false;
  if (this.regexp_eatQuantifierPrefix(state, noError)) {
    state.eat(
      63
      /* ? */
    );
    return true;
  }
  return false;
};
pp$1.regexp_eatQuantifierPrefix = function(state, noError) {
  return state.eat(
    42
    /* * */
  ) || state.eat(
    43
    /* + */
  ) || state.eat(
    63
    /* ? */
  ) || this.regexp_eatBracedQuantifier(state, noError);
};
pp$1.regexp_eatBracedQuantifier = function(state, noError) {
  var start = state.pos;
  if (state.eat(
    123
    /* { */
  )) {
    var min = 0, max = -1;
    if (this.regexp_eatDecimalDigits(state)) {
      min = state.lastIntValue;
      if (state.eat(
        44
        /* , */
      ) && this.regexp_eatDecimalDigits(state)) {
        max = state.lastIntValue;
      }
      if (state.eat(
        125
        /* } */
      )) {
        if (max !== -1 && max < min && !noError) {
          state.raise("numbers out of order in {} quantifier");
        }
        return true;
      }
    }
    if (state.switchU && !noError) {
      state.raise("Incomplete quantifier");
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatAtom = function(state) {
  return this.regexp_eatPatternCharacters(state) || state.eat(
    46
    /* . */
  ) || this.regexp_eatReverseSolidusAtomEscape(state) || this.regexp_eatCharacterClass(state) || this.regexp_eatUncapturingGroup(state) || this.regexp_eatCapturingGroup(state);
};
pp$1.regexp_eatReverseSolidusAtomEscape = function(state) {
  var start = state.pos;
  if (state.eat(
    92
    /* \ */
  )) {
    if (this.regexp_eatAtomEscape(state)) {
      return true;
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatUncapturingGroup = function(state) {
  var start = state.pos;
  if (state.eat(
    40
    /* ( */
  )) {
    if (state.eat(
      63
      /* ? */
    )) {
      if (this.options.ecmaVersion >= 16) {
        var addModifiers = this.regexp_eatModifiers(state);
        var hasHyphen = state.eat(
          45
          /* - */
        );
        if (addModifiers || hasHyphen) {
          for (var i2 = 0; i2 < addModifiers.length; i2++) {
            var modifier = addModifiers.charAt(i2);
            if (addModifiers.indexOf(modifier, i2 + 1) > -1) {
              state.raise("Duplicate regular expression modifiers");
            }
          }
          if (hasHyphen) {
            var removeModifiers = this.regexp_eatModifiers(state);
            if (!addModifiers && !removeModifiers && state.current() === 58) {
              state.raise("Invalid regular expression modifiers");
            }
            for (var i$1 = 0; i$1 < removeModifiers.length; i$1++) {
              var modifier$1 = removeModifiers.charAt(i$1);
              if (removeModifiers.indexOf(modifier$1, i$1 + 1) > -1 || addModifiers.indexOf(modifier$1) > -1) {
                state.raise("Duplicate regular expression modifiers");
              }
            }
          }
        }
      }
      if (state.eat(
        58
        /* : */
      )) {
        this.regexp_disjunction(state);
        if (state.eat(
          41
          /* ) */
        )) {
          return true;
        }
        state.raise("Unterminated group");
      }
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatCapturingGroup = function(state) {
  if (state.eat(
    40
    /* ( */
  )) {
    if (this.options.ecmaVersion >= 9) {
      this.regexp_groupSpecifier(state);
    } else if (state.current() === 63) {
      state.raise("Invalid group");
    }
    this.regexp_disjunction(state);
    if (state.eat(
      41
      /* ) */
    )) {
      state.numCapturingParens += 1;
      return true;
    }
    state.raise("Unterminated group");
  }
  return false;
};
pp$1.regexp_eatModifiers = function(state) {
  var modifiers = "";
  var ch = 0;
  while ((ch = state.current()) !== -1 && isRegularExpressionModifier(ch)) {
    modifiers += codePointToString(ch);
    state.advance();
  }
  return modifiers;
};
function isRegularExpressionModifier(ch) {
  return ch === 105 || ch === 109 || ch === 115;
}
pp$1.regexp_eatExtendedAtom = function(state) {
  return state.eat(
    46
    /* . */
  ) || this.regexp_eatReverseSolidusAtomEscape(state) || this.regexp_eatCharacterClass(state) || this.regexp_eatUncapturingGroup(state) || this.regexp_eatCapturingGroup(state) || this.regexp_eatInvalidBracedQuantifier(state) || this.regexp_eatExtendedPatternCharacter(state);
};
pp$1.regexp_eatInvalidBracedQuantifier = function(state) {
  if (this.regexp_eatBracedQuantifier(state, true)) {
    state.raise("Nothing to repeat");
  }
  return false;
};
pp$1.regexp_eatSyntaxCharacter = function(state) {
  var ch = state.current();
  if (isSyntaxCharacter(ch)) {
    state.lastIntValue = ch;
    state.advance();
    return true;
  }
  return false;
};
function isSyntaxCharacter(ch) {
  return ch === 36 || ch >= 40 && ch <= 43 || ch === 46 || ch === 63 || ch >= 91 && ch <= 94 || ch >= 123 && ch <= 125;
}
pp$1.regexp_eatPatternCharacters = function(state) {
  var start = state.pos;
  var ch = 0;
  while ((ch = state.current()) !== -1 && !isSyntaxCharacter(ch)) {
    state.advance();
  }
  return state.pos !== start;
};
pp$1.regexp_eatExtendedPatternCharacter = function(state) {
  var ch = state.current();
  if (ch !== -1 && ch !== 36 && !(ch >= 40 && ch <= 43) && ch !== 46 && ch !== 63 && ch !== 91 && ch !== 94 && ch !== 124) {
    state.advance();
    return true;
  }
  return false;
};
pp$1.regexp_groupSpecifier = function(state) {
  if (state.eat(
    63
    /* ? */
  )) {
    if (!this.regexp_eatGroupName(state)) {
      state.raise("Invalid group");
    }
    var trackDisjunction = this.options.ecmaVersion >= 16;
    var known = state.groupNames[state.lastStringValue];
    if (known) {
      if (trackDisjunction) {
        for (var i2 = 0, list2 = known; i2 < list2.length; i2 += 1) {
          var altID = list2[i2];
          if (!altID.separatedFrom(state.branchID)) {
            state.raise("Duplicate capture group name");
          }
        }
      } else {
        state.raise("Duplicate capture group name");
      }
    }
    if (trackDisjunction) {
      (known || (state.groupNames[state.lastStringValue] = [])).push(state.branchID);
    } else {
      state.groupNames[state.lastStringValue] = true;
    }
  }
};
pp$1.regexp_eatGroupName = function(state) {
  state.lastStringValue = "";
  if (state.eat(
    60
    /* < */
  )) {
    if (this.regexp_eatRegExpIdentifierName(state) && state.eat(
      62
      /* > */
    )) {
      return true;
    }
    state.raise("Invalid capture group name");
  }
  return false;
};
pp$1.regexp_eatRegExpIdentifierName = function(state) {
  state.lastStringValue = "";
  if (this.regexp_eatRegExpIdentifierStart(state)) {
    state.lastStringValue += codePointToString(state.lastIntValue);
    while (this.regexp_eatRegExpIdentifierPart(state)) {
      state.lastStringValue += codePointToString(state.lastIntValue);
    }
    return true;
  }
  return false;
};
pp$1.regexp_eatRegExpIdentifierStart = function(state) {
  var start = state.pos;
  var forceU = this.options.ecmaVersion >= 11;
  var ch = state.current(forceU);
  state.advance(forceU);
  if (ch === 92 && this.regexp_eatRegExpUnicodeEscapeSequence(state, forceU)) {
    ch = state.lastIntValue;
  }
  if (isRegExpIdentifierStart(ch)) {
    state.lastIntValue = ch;
    return true;
  }
  state.pos = start;
  return false;
};
function isRegExpIdentifierStart(ch) {
  return isIdentifierStart(ch, true) || ch === 36 || ch === 95;
}
pp$1.regexp_eatRegExpIdentifierPart = function(state) {
  var start = state.pos;
  var forceU = this.options.ecmaVersion >= 11;
  var ch = state.current(forceU);
  state.advance(forceU);
  if (ch === 92 && this.regexp_eatRegExpUnicodeEscapeSequence(state, forceU)) {
    ch = state.lastIntValue;
  }
  if (isRegExpIdentifierPart(ch)) {
    state.lastIntValue = ch;
    return true;
  }
  state.pos = start;
  return false;
};
function isRegExpIdentifierPart(ch) {
  return isIdentifierChar(ch, true) || ch === 36 || ch === 95 || ch === 8204 || ch === 8205;
}
pp$1.regexp_eatAtomEscape = function(state) {
  if (this.regexp_eatBackReference(state) || this.regexp_eatCharacterClassEscape(state) || this.regexp_eatCharacterEscape(state) || state.switchN && this.regexp_eatKGroupName(state)) {
    return true;
  }
  if (state.switchU) {
    if (state.current() === 99) {
      state.raise("Invalid unicode escape");
    }
    state.raise("Invalid escape");
  }
  return false;
};
pp$1.regexp_eatBackReference = function(state) {
  var start = state.pos;
  if (this.regexp_eatDecimalEscape(state)) {
    var n = state.lastIntValue;
    if (state.switchU) {
      if (n > state.maxBackReference) {
        state.maxBackReference = n;
      }
      return true;
    }
    if (n <= state.numCapturingParens) {
      return true;
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatKGroupName = function(state) {
  if (state.eat(
    107
    /* k */
  )) {
    if (this.regexp_eatGroupName(state)) {
      state.backReferenceNames.push(state.lastStringValue);
      return true;
    }
    state.raise("Invalid named reference");
  }
  return false;
};
pp$1.regexp_eatCharacterEscape = function(state) {
  return this.regexp_eatControlEscape(state) || this.regexp_eatCControlLetter(state) || this.regexp_eatZero(state) || this.regexp_eatHexEscapeSequence(state) || this.regexp_eatRegExpUnicodeEscapeSequence(state, false) || !state.switchU && this.regexp_eatLegacyOctalEscapeSequence(state) || this.regexp_eatIdentityEscape(state);
};
pp$1.regexp_eatCControlLetter = function(state) {
  var start = state.pos;
  if (state.eat(
    99
    /* c */
  )) {
    if (this.regexp_eatControlLetter(state)) {
      return true;
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatZero = function(state) {
  if (state.current() === 48 && !isDecimalDigit(state.lookahead())) {
    state.lastIntValue = 0;
    state.advance();
    return true;
  }
  return false;
};
pp$1.regexp_eatControlEscape = function(state) {
  var ch = state.current();
  if (ch === 116) {
    state.lastIntValue = 9;
    state.advance();
    return true;
  }
  if (ch === 110) {
    state.lastIntValue = 10;
    state.advance();
    return true;
  }
  if (ch === 118) {
    state.lastIntValue = 11;
    state.advance();
    return true;
  }
  if (ch === 102) {
    state.lastIntValue = 12;
    state.advance();
    return true;
  }
  if (ch === 114) {
    state.lastIntValue = 13;
    state.advance();
    return true;
  }
  return false;
};
pp$1.regexp_eatControlLetter = function(state) {
  var ch = state.current();
  if (isControlLetter(ch)) {
    state.lastIntValue = ch % 32;
    state.advance();
    return true;
  }
  return false;
};
function isControlLetter(ch) {
  return ch >= 65 && ch <= 90 || ch >= 97 && ch <= 122;
}
pp$1.regexp_eatRegExpUnicodeEscapeSequence = function(state, forceU) {
  if (forceU === void 0) forceU = false;
  var start = state.pos;
  var switchU = forceU || state.switchU;
  if (state.eat(
    117
    /* u */
  )) {
    if (this.regexp_eatFixedHexDigits(state, 4)) {
      var lead = state.lastIntValue;
      if (switchU && lead >= 55296 && lead <= 56319) {
        var leadSurrogateEnd = state.pos;
        if (state.eat(
          92
          /* \ */
        ) && state.eat(
          117
          /* u */
        ) && this.regexp_eatFixedHexDigits(state, 4)) {
          var trail = state.lastIntValue;
          if (trail >= 56320 && trail <= 57343) {
            state.lastIntValue = (lead - 55296) * 1024 + (trail - 56320) + 65536;
            return true;
          }
        }
        state.pos = leadSurrogateEnd;
        state.lastIntValue = lead;
      }
      return true;
    }
    if (switchU && state.eat(
      123
      /* { */
    ) && this.regexp_eatHexDigits(state) && state.eat(
      125
      /* } */
    ) && isValidUnicode(state.lastIntValue)) {
      return true;
    }
    if (switchU) {
      state.raise("Invalid unicode escape");
    }
    state.pos = start;
  }
  return false;
};
function isValidUnicode(ch) {
  return ch >= 0 && ch <= 1114111;
}
pp$1.regexp_eatIdentityEscape = function(state) {
  if (state.switchU) {
    if (this.regexp_eatSyntaxCharacter(state)) {
      return true;
    }
    if (state.eat(
      47
      /* / */
    )) {
      state.lastIntValue = 47;
      return true;
    }
    return false;
  }
  var ch = state.current();
  if (ch !== 99 && (!state.switchN || ch !== 107)) {
    state.lastIntValue = ch;
    state.advance();
    return true;
  }
  return false;
};
pp$1.regexp_eatDecimalEscape = function(state) {
  state.lastIntValue = 0;
  var ch = state.current();
  if (ch >= 49 && ch <= 57) {
    do {
      state.lastIntValue = 10 * state.lastIntValue + (ch - 48);
      state.advance();
    } while ((ch = state.current()) >= 48 && ch <= 57);
    return true;
  }
  return false;
};
var CharSetNone = 0;
var CharSetOk = 1;
var CharSetString = 2;
pp$1.regexp_eatCharacterClassEscape = function(state) {
  var ch = state.current();
  if (isCharacterClassEscape(ch)) {
    state.lastIntValue = -1;
    state.advance();
    return CharSetOk;
  }
  var negate = false;
  if (state.switchU && this.options.ecmaVersion >= 9 && ((negate = ch === 80) || ch === 112)) {
    state.lastIntValue = -1;
    state.advance();
    var result;
    if (state.eat(
      123
      /* { */
    ) && (result = this.regexp_eatUnicodePropertyValueExpression(state)) && state.eat(
      125
      /* } */
    )) {
      if (negate && result === CharSetString) {
        state.raise("Invalid property name");
      }
      return result;
    }
    state.raise("Invalid property name");
  }
  return CharSetNone;
};
function isCharacterClassEscape(ch) {
  return ch === 100 || ch === 68 || ch === 115 || ch === 83 || ch === 119 || ch === 87;
}
pp$1.regexp_eatUnicodePropertyValueExpression = function(state) {
  var start = state.pos;
  if (this.regexp_eatUnicodePropertyName(state) && state.eat(
    61
    /* = */
  )) {
    var name = state.lastStringValue;
    if (this.regexp_eatUnicodePropertyValue(state)) {
      var value = state.lastStringValue;
      this.regexp_validateUnicodePropertyNameAndValue(state, name, value);
      return CharSetOk;
    }
  }
  state.pos = start;
  if (this.regexp_eatLoneUnicodePropertyNameOrValue(state)) {
    var nameOrValue = state.lastStringValue;
    return this.regexp_validateUnicodePropertyNameOrValue(state, nameOrValue);
  }
  return CharSetNone;
};
pp$1.regexp_validateUnicodePropertyNameAndValue = function(state, name, value) {
  if (!hasOwn(state.unicodeProperties.nonBinary, name)) {
    state.raise("Invalid property name");
  }
  if (!state.unicodeProperties.nonBinary[name].test(value)) {
    state.raise("Invalid property value");
  }
};
pp$1.regexp_validateUnicodePropertyNameOrValue = function(state, nameOrValue) {
  if (state.unicodeProperties.binary.test(nameOrValue)) {
    return CharSetOk;
  }
  if (state.switchV && state.unicodeProperties.binaryOfStrings.test(nameOrValue)) {
    return CharSetString;
  }
  state.raise("Invalid property name");
};
pp$1.regexp_eatUnicodePropertyName = function(state) {
  var ch = 0;
  state.lastStringValue = "";
  while (isUnicodePropertyNameCharacter(ch = state.current())) {
    state.lastStringValue += codePointToString(ch);
    state.advance();
  }
  return state.lastStringValue !== "";
};
function isUnicodePropertyNameCharacter(ch) {
  return isControlLetter(ch) || ch === 95;
}
pp$1.regexp_eatUnicodePropertyValue = function(state) {
  var ch = 0;
  state.lastStringValue = "";
  while (isUnicodePropertyValueCharacter(ch = state.current())) {
    state.lastStringValue += codePointToString(ch);
    state.advance();
  }
  return state.lastStringValue !== "";
};
function isUnicodePropertyValueCharacter(ch) {
  return isUnicodePropertyNameCharacter(ch) || isDecimalDigit(ch);
}
pp$1.regexp_eatLoneUnicodePropertyNameOrValue = function(state) {
  return this.regexp_eatUnicodePropertyValue(state);
};
pp$1.regexp_eatCharacterClass = function(state) {
  if (state.eat(
    91
    /* [ */
  )) {
    var negate = state.eat(
      94
      /* ^ */
    );
    var result = this.regexp_classContents(state);
    if (!state.eat(
      93
      /* ] */
    )) {
      state.raise("Unterminated character class");
    }
    if (negate && result === CharSetString) {
      state.raise("Negated character class may contain strings");
    }
    return true;
  }
  return false;
};
pp$1.regexp_classContents = function(state) {
  if (state.current() === 93) {
    return CharSetOk;
  }
  if (state.switchV) {
    return this.regexp_classSetExpression(state);
  }
  this.regexp_nonEmptyClassRanges(state);
  return CharSetOk;
};
pp$1.regexp_nonEmptyClassRanges = function(state) {
  while (this.regexp_eatClassAtom(state)) {
    var left = state.lastIntValue;
    if (state.eat(
      45
      /* - */
    ) && this.regexp_eatClassAtom(state)) {
      var right = state.lastIntValue;
      if (state.switchU && (left === -1 || right === -1)) {
        state.raise("Invalid character class");
      }
      if (left !== -1 && right !== -1 && left > right) {
        state.raise("Range out of order in character class");
      }
    }
  }
};
pp$1.regexp_eatClassAtom = function(state) {
  var start = state.pos;
  if (state.eat(
    92
    /* \ */
  )) {
    if (this.regexp_eatClassEscape(state)) {
      return true;
    }
    if (state.switchU) {
      var ch$1 = state.current();
      if (ch$1 === 99 || isOctalDigit(ch$1)) {
        state.raise("Invalid class escape");
      }
      state.raise("Invalid escape");
    }
    state.pos = start;
  }
  var ch = state.current();
  if (ch !== 93) {
    state.lastIntValue = ch;
    state.advance();
    return true;
  }
  return false;
};
pp$1.regexp_eatClassEscape = function(state) {
  var start = state.pos;
  if (state.eat(
    98
    /* b */
  )) {
    state.lastIntValue = 8;
    return true;
  }
  if (state.switchU && state.eat(
    45
    /* - */
  )) {
    state.lastIntValue = 45;
    return true;
  }
  if (!state.switchU && state.eat(
    99
    /* c */
  )) {
    if (this.regexp_eatClassControlLetter(state)) {
      return true;
    }
    state.pos = start;
  }
  return this.regexp_eatCharacterClassEscape(state) || this.regexp_eatCharacterEscape(state);
};
pp$1.regexp_classSetExpression = function(state) {
  var result = CharSetOk, subResult;
  if (this.regexp_eatClassSetRange(state)) ;
  else if (subResult = this.regexp_eatClassSetOperand(state)) {
    if (subResult === CharSetString) {
      result = CharSetString;
    }
    var start = state.pos;
    while (state.eatChars(
      [38, 38]
      /* && */
    )) {
      if (state.current() !== 38 && (subResult = this.regexp_eatClassSetOperand(state))) {
        if (subResult !== CharSetString) {
          result = CharSetOk;
        }
        continue;
      }
      state.raise("Invalid character in character class");
    }
    if (start !== state.pos) {
      return result;
    }
    while (state.eatChars(
      [45, 45]
      /* -- */
    )) {
      if (this.regexp_eatClassSetOperand(state)) {
        continue;
      }
      state.raise("Invalid character in character class");
    }
    if (start !== state.pos) {
      return result;
    }
  } else {
    state.raise("Invalid character in character class");
  }
  for (; ; ) {
    if (this.regexp_eatClassSetRange(state)) {
      continue;
    }
    subResult = this.regexp_eatClassSetOperand(state);
    if (!subResult) {
      return result;
    }
    if (subResult === CharSetString) {
      result = CharSetString;
    }
  }
};
pp$1.regexp_eatClassSetRange = function(state) {
  var start = state.pos;
  if (this.regexp_eatClassSetCharacter(state)) {
    var left = state.lastIntValue;
    if (state.eat(
      45
      /* - */
    ) && this.regexp_eatClassSetCharacter(state)) {
      var right = state.lastIntValue;
      if (left !== -1 && right !== -1 && left > right) {
        state.raise("Range out of order in character class");
      }
      return true;
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatClassSetOperand = function(state) {
  if (this.regexp_eatClassSetCharacter(state)) {
    return CharSetOk;
  }
  return this.regexp_eatClassStringDisjunction(state) || this.regexp_eatNestedClass(state);
};
pp$1.regexp_eatNestedClass = function(state) {
  var start = state.pos;
  if (state.eat(
    91
    /* [ */
  )) {
    var negate = state.eat(
      94
      /* ^ */
    );
    var result = this.regexp_classContents(state);
    if (state.eat(
      93
      /* ] */
    )) {
      if (negate && result === CharSetString) {
        state.raise("Negated character class may contain strings");
      }
      return result;
    }
    state.pos = start;
  }
  if (state.eat(
    92
    /* \ */
  )) {
    var result$1 = this.regexp_eatCharacterClassEscape(state);
    if (result$1) {
      return result$1;
    }
    state.pos = start;
  }
  return null;
};
pp$1.regexp_eatClassStringDisjunction = function(state) {
  var start = state.pos;
  if (state.eatChars(
    [92, 113]
    /* \q */
  )) {
    if (state.eat(
      123
      /* { */
    )) {
      var result = this.regexp_classStringDisjunctionContents(state);
      if (state.eat(
        125
        /* } */
      )) {
        return result;
      }
    } else {
      state.raise("Invalid escape");
    }
    state.pos = start;
  }
  return null;
};
pp$1.regexp_classStringDisjunctionContents = function(state) {
  var result = this.regexp_classString(state);
  while (state.eat(
    124
    /* | */
  )) {
    if (this.regexp_classString(state) === CharSetString) {
      result = CharSetString;
    }
  }
  return result;
};
pp$1.regexp_classString = function(state) {
  var count = 0;
  while (this.regexp_eatClassSetCharacter(state)) {
    count++;
  }
  return count === 1 ? CharSetOk : CharSetString;
};
pp$1.regexp_eatClassSetCharacter = function(state) {
  var start = state.pos;
  if (state.eat(
    92
    /* \ */
  )) {
    if (this.regexp_eatCharacterEscape(state) || this.regexp_eatClassSetReservedPunctuator(state)) {
      return true;
    }
    if (state.eat(
      98
      /* b */
    )) {
      state.lastIntValue = 8;
      return true;
    }
    state.pos = start;
    return false;
  }
  var ch = state.current();
  if (ch < 0 || ch === state.lookahead() && isClassSetReservedDoublePunctuatorCharacter(ch)) {
    return false;
  }
  if (isClassSetSyntaxCharacter(ch)) {
    return false;
  }
  state.advance();
  state.lastIntValue = ch;
  return true;
};
function isClassSetReservedDoublePunctuatorCharacter(ch) {
  return ch === 33 || ch >= 35 && ch <= 38 || ch >= 42 && ch <= 44 || ch === 46 || ch >= 58 && ch <= 64 || ch === 94 || ch === 96 || ch === 126;
}
function isClassSetSyntaxCharacter(ch) {
  return ch === 40 || ch === 41 || ch === 45 || ch === 47 || ch >= 91 && ch <= 93 || ch >= 123 && ch <= 125;
}
pp$1.regexp_eatClassSetReservedPunctuator = function(state) {
  var ch = state.current();
  if (isClassSetReservedPunctuator(ch)) {
    state.lastIntValue = ch;
    state.advance();
    return true;
  }
  return false;
};
function isClassSetReservedPunctuator(ch) {
  return ch === 33 || ch === 35 || ch === 37 || ch === 38 || ch === 44 || ch === 45 || ch >= 58 && ch <= 62 || ch === 64 || ch === 96 || ch === 126;
}
pp$1.regexp_eatClassControlLetter = function(state) {
  var ch = state.current();
  if (isDecimalDigit(ch) || ch === 95) {
    state.lastIntValue = ch % 32;
    state.advance();
    return true;
  }
  return false;
};
pp$1.regexp_eatHexEscapeSequence = function(state) {
  var start = state.pos;
  if (state.eat(
    120
    /* x */
  )) {
    if (this.regexp_eatFixedHexDigits(state, 2)) {
      return true;
    }
    if (state.switchU) {
      state.raise("Invalid escape");
    }
    state.pos = start;
  }
  return false;
};
pp$1.regexp_eatDecimalDigits = function(state) {
  var start = state.pos;
  var ch = 0;
  state.lastIntValue = 0;
  while (isDecimalDigit(ch = state.current())) {
    state.lastIntValue = 10 * state.lastIntValue + (ch - 48);
    state.advance();
  }
  return state.pos !== start;
};
function isDecimalDigit(ch) {
  return ch >= 48 && ch <= 57;
}
pp$1.regexp_eatHexDigits = function(state) {
  var start = state.pos;
  var ch = 0;
  state.lastIntValue = 0;
  while (isHexDigit(ch = state.current())) {
    state.lastIntValue = 16 * state.lastIntValue + hexToInt(ch);
    state.advance();
  }
  return state.pos !== start;
};
function isHexDigit(ch) {
  return ch >= 48 && ch <= 57 || ch >= 65 && ch <= 70 || ch >= 97 && ch <= 102;
}
function hexToInt(ch) {
  if (ch >= 65 && ch <= 70) {
    return 10 + (ch - 65);
  }
  if (ch >= 97 && ch <= 102) {
    return 10 + (ch - 97);
  }
  return ch - 48;
}
pp$1.regexp_eatLegacyOctalEscapeSequence = function(state) {
  if (this.regexp_eatOctalDigit(state)) {
    var n1 = state.lastIntValue;
    if (this.regexp_eatOctalDigit(state)) {
      var n2 = state.lastIntValue;
      if (n1 <= 3 && this.regexp_eatOctalDigit(state)) {
        state.lastIntValue = n1 * 64 + n2 * 8 + state.lastIntValue;
      } else {
        state.lastIntValue = n1 * 8 + n2;
      }
    } else {
      state.lastIntValue = n1;
    }
    return true;
  }
  return false;
};
pp$1.regexp_eatOctalDigit = function(state) {
  var ch = state.current();
  if (isOctalDigit(ch)) {
    state.lastIntValue = ch - 48;
    state.advance();
    return true;
  }
  state.lastIntValue = 0;
  return false;
};
function isOctalDigit(ch) {
  return ch >= 48 && ch <= 55;
}
pp$1.regexp_eatFixedHexDigits = function(state, length) {
  var start = state.pos;
  state.lastIntValue = 0;
  for (var i2 = 0; i2 < length; ++i2) {
    var ch = state.current();
    if (!isHexDigit(ch)) {
      state.pos = start;
      return false;
    }
    state.lastIntValue = 16 * state.lastIntValue + hexToInt(ch);
    state.advance();
  }
  return true;
};
var Token = function Token2(p) {
  this.type = p.type;
  this.value = p.value;
  this.start = p.start;
  this.end = p.end;
  if (p.options.locations) {
    this.loc = new SourceLocation(p, p.startLoc, p.endLoc);
  }
  if (p.options.ranges) {
    this.range = [p.start, p.end];
  }
};
var pp = Parser.prototype;
pp.next = function(ignoreEscapeSequenceInKeyword) {
  if (!ignoreEscapeSequenceInKeyword && this.type.keyword && this.containsEsc) {
    this.raiseRecoverable(this.start, "Escape sequence in keyword " + this.type.keyword);
  }
  if (this.options.onToken) {
    this.options.onToken(new Token(this));
  }
  this.lastTokEnd = this.end;
  this.lastTokStart = this.start;
  this.lastTokEndLoc = this.endLoc;
  this.lastTokStartLoc = this.startLoc;
  this.nextToken();
};
pp.getToken = function() {
  this.next();
  return new Token(this);
};
if (typeof Symbol !== "undefined") {
  pp[Symbol.iterator] = function() {
    var this$1$1 = this;
    return {
      next: function() {
        var token = this$1$1.getToken();
        return {
          done: token.type === types$1.eof,
          value: token
        };
      }
    };
  };
}
pp.nextToken = function() {
  var curContext = this.curContext();
  if (!curContext || !curContext.preserveSpace) {
    this.skipSpace();
  }
  this.start = this.pos;
  if (this.options.locations) {
    this.startLoc = this.curPosition();
  }
  if (this.pos >= this.input.length) {
    return this.finishToken(types$1.eof);
  }
  if (curContext.override) {
    return curContext.override(this);
  } else {
    this.readToken(this.fullCharCodeAtPos());
  }
};
pp.readToken = function(code) {
  if (isIdentifierStart(code, this.options.ecmaVersion >= 6) || code === 92) {
    return this.readWord();
  }
  return this.getTokenFromCode(code);
};
pp.fullCharCodeAt = function(pos) {
  var code = this.input.charCodeAt(pos);
  if (code <= 55295 || code >= 56320) {
    return code;
  }
  var next = this.input.charCodeAt(pos + 1);
  return next <= 56319 || next >= 57344 ? code : (code << 10) + next - 56613888;
};
pp.fullCharCodeAtPos = function() {
  return this.fullCharCodeAt(this.pos);
};
pp.skipBlockComment = function() {
  var startLoc = this.options.onComment && this.curPosition();
  var start = this.pos, end = this.input.indexOf("*/", this.pos += 2);
  if (end === -1) {
    this.raise(this.pos - 2, "Unterminated comment");
  }
  this.pos = end + 2;
  if (this.options.locations) {
    for (var nextBreak = void 0, pos = start; (nextBreak = nextLineBreak(this.input, pos, this.pos)) > -1; ) {
      ++this.curLine;
      pos = this.lineStart = nextBreak;
    }
  }
  if (this.options.onComment) {
    this.options.onComment(
      true,
      this.input.slice(start + 2, end),
      start,
      this.pos,
      startLoc,
      this.curPosition()
    );
  }
};
pp.skipLineComment = function(startSkip) {
  var start = this.pos;
  var startLoc = this.options.onComment && this.curPosition();
  var ch = this.input.charCodeAt(this.pos += startSkip);
  while (this.pos < this.input.length && !isNewLine(ch)) {
    ch = this.input.charCodeAt(++this.pos);
  }
  if (this.options.onComment) {
    this.options.onComment(
      false,
      this.input.slice(start + startSkip, this.pos),
      start,
      this.pos,
      startLoc,
      this.curPosition()
    );
  }
};
pp.skipSpace = function() {
  loop: while (this.pos < this.input.length) {
    var ch = this.input.charCodeAt(this.pos);
    switch (ch) {
      case 32:
      case 160:
        ++this.pos;
        break;
      case 13:
        if (this.input.charCodeAt(this.pos + 1) === 10) {
          ++this.pos;
        }
      case 10:
      case 8232:
      case 8233:
        ++this.pos;
        if (this.options.locations) {
          ++this.curLine;
          this.lineStart = this.pos;
        }
        break;
      case 47:
        switch (this.input.charCodeAt(this.pos + 1)) {
          case 42:
            this.skipBlockComment();
            break;
          case 47:
            this.skipLineComment(2);
            break;
          default:
            break loop;
        }
        break;
      default:
        if (ch > 8 && ch < 14 || ch >= 5760 && nonASCIIwhitespace.test(String.fromCharCode(ch))) {
          ++this.pos;
        } else {
          break loop;
        }
    }
  }
};
pp.finishToken = function(type, val) {
  this.end = this.pos;
  if (this.options.locations) {
    this.endLoc = this.curPosition();
  }
  var prevType = this.type;
  this.type = type;
  this.value = val;
  this.updateContext(prevType);
};
pp.readToken_dot = function() {
  var next = this.input.charCodeAt(this.pos + 1);
  if (next >= 48 && next <= 57) {
    return this.readNumber(true);
  }
  var next2 = this.input.charCodeAt(this.pos + 2);
  if (this.options.ecmaVersion >= 6 && next === 46 && next2 === 46) {
    this.pos += 3;
    return this.finishToken(types$1.ellipsis);
  } else {
    ++this.pos;
    return this.finishToken(types$1.dot);
  }
};
pp.readToken_slash = function() {
  var next = this.input.charCodeAt(this.pos + 1);
  if (this.exprAllowed) {
    ++this.pos;
    return this.readRegexp();
  }
  if (next === 61) {
    return this.finishOp(types$1.assign, 2);
  }
  return this.finishOp(types$1.slash, 1);
};
pp.readToken_mult_modulo_exp = function(code) {
  var next = this.input.charCodeAt(this.pos + 1);
  var size = 1;
  var tokentype = code === 42 ? types$1.star : types$1.modulo;
  if (this.options.ecmaVersion >= 7 && code === 42 && next === 42) {
    ++size;
    tokentype = types$1.starstar;
    next = this.input.charCodeAt(this.pos + 2);
  }
  if (next === 61) {
    return this.finishOp(types$1.assign, size + 1);
  }
  return this.finishOp(tokentype, size);
};
pp.readToken_pipe_amp = function(code) {
  var next = this.input.charCodeAt(this.pos + 1);
  if (next === code) {
    if (this.options.ecmaVersion >= 12) {
      var next2 = this.input.charCodeAt(this.pos + 2);
      if (next2 === 61) {
        return this.finishOp(types$1.assign, 3);
      }
    }
    return this.finishOp(code === 124 ? types$1.logicalOR : types$1.logicalAND, 2);
  }
  if (next === 61) {
    return this.finishOp(types$1.assign, 2);
  }
  return this.finishOp(code === 124 ? types$1.bitwiseOR : types$1.bitwiseAND, 1);
};
pp.readToken_caret = function() {
  var next = this.input.charCodeAt(this.pos + 1);
  if (next === 61) {
    return this.finishOp(types$1.assign, 2);
  }
  return this.finishOp(types$1.bitwiseXOR, 1);
};
pp.readToken_plus_min = function(code) {
  var next = this.input.charCodeAt(this.pos + 1);
  if (next === code) {
    if (next === 45 && !this.inModule && this.input.charCodeAt(this.pos + 2) === 62 && (this.lastTokEnd === 0 || lineBreak.test(this.input.slice(this.lastTokEnd, this.pos)))) {
      this.skipLineComment(3);
      this.skipSpace();
      return this.nextToken();
    }
    return this.finishOp(types$1.incDec, 2);
  }
  if (next === 61) {
    return this.finishOp(types$1.assign, 2);
  }
  return this.finishOp(types$1.plusMin, 1);
};
pp.readToken_lt_gt = function(code) {
  var next = this.input.charCodeAt(this.pos + 1);
  var size = 1;
  if (next === code) {
    size = code === 62 && this.input.charCodeAt(this.pos + 2) === 62 ? 3 : 2;
    if (this.input.charCodeAt(this.pos + size) === 61) {
      return this.finishOp(types$1.assign, size + 1);
    }
    return this.finishOp(types$1.bitShift, size);
  }
  if (next === 33 && code === 60 && !this.inModule && this.input.charCodeAt(this.pos + 2) === 45 && this.input.charCodeAt(this.pos + 3) === 45) {
    this.skipLineComment(4);
    this.skipSpace();
    return this.nextToken();
  }
  if (next === 61) {
    size = 2;
  }
  return this.finishOp(types$1.relational, size);
};
pp.readToken_eq_excl = function(code) {
  var next = this.input.charCodeAt(this.pos + 1);
  if (next === 61) {
    return this.finishOp(types$1.equality, this.input.charCodeAt(this.pos + 2) === 61 ? 3 : 2);
  }
  if (code === 61 && next === 62 && this.options.ecmaVersion >= 6) {
    this.pos += 2;
    return this.finishToken(types$1.arrow);
  }
  return this.finishOp(code === 61 ? types$1.eq : types$1.prefix, 1);
};
pp.readToken_question = function() {
  var ecmaVersion2 = this.options.ecmaVersion;
  if (ecmaVersion2 >= 11) {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === 46) {
      var next2 = this.input.charCodeAt(this.pos + 2);
      if (next2 < 48 || next2 > 57) {
        return this.finishOp(types$1.questionDot, 2);
      }
    }
    if (next === 63) {
      if (ecmaVersion2 >= 12) {
        var next2$1 = this.input.charCodeAt(this.pos + 2);
        if (next2$1 === 61) {
          return this.finishOp(types$1.assign, 3);
        }
      }
      return this.finishOp(types$1.coalesce, 2);
    }
  }
  return this.finishOp(types$1.question, 1);
};
pp.readToken_numberSign = function() {
  var ecmaVersion2 = this.options.ecmaVersion;
  var code = 35;
  if (ecmaVersion2 >= 13) {
    ++this.pos;
    code = this.fullCharCodeAtPos();
    if (isIdentifierStart(code, true) || code === 92) {
      return this.finishToken(types$1.privateId, this.readWord1());
    }
  }
  this.raise(this.pos, "Unexpected character '" + codePointToString(code) + "'");
};
pp.getTokenFromCode = function(code) {
  switch (code) {
    // The interpretation of a dot depends on whether it is followed
    // by a digit or another two dots.
    case 46:
      return this.readToken_dot();
    // Punctuation tokens.
    case 40:
      ++this.pos;
      return this.finishToken(types$1.parenL);
    case 41:
      ++this.pos;
      return this.finishToken(types$1.parenR);
    case 59:
      ++this.pos;
      return this.finishToken(types$1.semi);
    case 44:
      ++this.pos;
      return this.finishToken(types$1.comma);
    case 91:
      ++this.pos;
      return this.finishToken(types$1.bracketL);
    case 93:
      ++this.pos;
      return this.finishToken(types$1.bracketR);
    case 123:
      ++this.pos;
      return this.finishToken(types$1.braceL);
    case 125:
      ++this.pos;
      return this.finishToken(types$1.braceR);
    case 58:
      ++this.pos;
      return this.finishToken(types$1.colon);
    case 96:
      if (this.options.ecmaVersion < 6) {
        break;
      }
      ++this.pos;
      return this.finishToken(types$1.backQuote);
    case 48:
      var next = this.input.charCodeAt(this.pos + 1);
      if (next === 120 || next === 88) {
        return this.readRadixNumber(16);
      }
      if (this.options.ecmaVersion >= 6) {
        if (next === 111 || next === 79) {
          return this.readRadixNumber(8);
        }
        if (next === 98 || next === 66) {
          return this.readRadixNumber(2);
        }
      }
    // Anything else beginning with a digit is an integer, octal
    // number, or float.
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
      return this.readNumber(false);
    // Quotes produce strings.
    case 34:
    case 39:
      return this.readString(code);
    // Operators are parsed inline in tiny state machines. '=' (61) is
    // often referred to. `finishOp` simply skips the amount of
    // characters it is given as second argument, and returns a token
    // of the type given by its first argument.
    case 47:
      return this.readToken_slash();
    case 37:
    case 42:
      return this.readToken_mult_modulo_exp(code);
    case 124:
    case 38:
      return this.readToken_pipe_amp(code);
    case 94:
      return this.readToken_caret();
    case 43:
    case 45:
      return this.readToken_plus_min(code);
    case 60:
    case 62:
      return this.readToken_lt_gt(code);
    case 61:
    case 33:
      return this.readToken_eq_excl(code);
    case 63:
      return this.readToken_question();
    case 126:
      return this.finishOp(types$1.prefix, 1);
    case 35:
      return this.readToken_numberSign();
  }
  this.raise(this.pos, "Unexpected character '" + codePointToString(code) + "'");
};
pp.finishOp = function(type, size) {
  var str2 = this.input.slice(this.pos, this.pos + size);
  this.pos += size;
  return this.finishToken(type, str2);
};
pp.readRegexp = function() {
  var escaped, inClass, start = this.pos;
  for (; ; ) {
    if (this.pos >= this.input.length) {
      this.raise(start, "Unterminated regular expression");
    }
    var ch = this.input.charAt(this.pos);
    if (lineBreak.test(ch)) {
      this.raise(start, "Unterminated regular expression");
    }
    if (!escaped) {
      if (ch === "[") {
        inClass = true;
      } else if (ch === "]" && inClass) {
        inClass = false;
      } else if (ch === "/" && !inClass) {
        break;
      }
      escaped = ch === "\\";
    } else {
      escaped = false;
    }
    ++this.pos;
  }
  var pattern = this.input.slice(start, this.pos);
  ++this.pos;
  var flagsStart = this.pos;
  var flags = this.readWord1();
  if (this.containsEsc) {
    this.unexpected(flagsStart);
  }
  var state = this.regexpState || (this.regexpState = new RegExpValidationState(this));
  state.reset(start, pattern, flags);
  this.validateRegExpFlags(state);
  this.validateRegExpPattern(state);
  var value = null;
  try {
    value = new RegExp(pattern, flags);
  } catch (e) {
  }
  return this.finishToken(types$1.regexp, { pattern, flags, value });
};
pp.readInt = function(radix, len, maybeLegacyOctalNumericLiteral) {
  var allowSeparators = this.options.ecmaVersion >= 12 && len === void 0;
  var isLegacyOctalNumericLiteral = maybeLegacyOctalNumericLiteral && this.input.charCodeAt(this.pos) === 48;
  var start = this.pos, total = 0, lastCode = 0;
  for (var i2 = 0, e = len == null ? Infinity : len; i2 < e; ++i2, ++this.pos) {
    var code = this.input.charCodeAt(this.pos), val = void 0;
    if (allowSeparators && code === 95) {
      if (isLegacyOctalNumericLiteral) {
        this.raiseRecoverable(this.pos, "Numeric separator is not allowed in legacy octal numeric literals");
      }
      if (lastCode === 95) {
        this.raiseRecoverable(this.pos, "Numeric separator must be exactly one underscore");
      }
      if (i2 === 0) {
        this.raiseRecoverable(this.pos, "Numeric separator is not allowed at the first of digits");
      }
      lastCode = code;
      continue;
    }
    if (code >= 97) {
      val = code - 97 + 10;
    } else if (code >= 65) {
      val = code - 65 + 10;
    } else if (code >= 48 && code <= 57) {
      val = code - 48;
    } else {
      val = Infinity;
    }
    if (val >= radix) {
      break;
    }
    lastCode = code;
    total = total * radix + val;
  }
  if (allowSeparators && lastCode === 95) {
    this.raiseRecoverable(this.pos - 1, "Numeric separator is not allowed at the last of digits");
  }
  if (this.pos === start || len != null && this.pos - start !== len) {
    return null;
  }
  return total;
};
function stringToNumber(str2, isLegacyOctalNumericLiteral) {
  if (isLegacyOctalNumericLiteral) {
    return parseInt(str2, 8);
  }
  return parseFloat(str2.replace(/_/g, ""));
}
function stringToBigInt(str2) {
  if (typeof BigInt !== "function") {
    return null;
  }
  return BigInt(str2.replace(/_/g, ""));
}
pp.readRadixNumber = function(radix) {
  var start = this.pos;
  this.pos += 2;
  var val = this.readInt(radix);
  if (val == null) {
    this.raise(this.start + 2, "Expected number in radix " + radix);
  }
  if (this.options.ecmaVersion >= 11 && this.input.charCodeAt(this.pos) === 110) {
    val = stringToBigInt(this.input.slice(start, this.pos));
    ++this.pos;
  } else if (isIdentifierStart(this.fullCharCodeAtPos())) {
    this.raise(this.pos, "Identifier directly after number");
  }
  return this.finishToken(types$1.num, val);
};
pp.readNumber = function(startsWithDot) {
  var start = this.pos;
  if (!startsWithDot && this.readInt(10, void 0, true) === null) {
    this.raise(start, "Invalid number");
  }
  var octal = this.pos - start >= 2 && this.input.charCodeAt(start) === 48;
  if (octal && this.strict) {
    this.raise(start, "Invalid number");
  }
  var next = this.input.charCodeAt(this.pos);
  if (!octal && !startsWithDot && this.options.ecmaVersion >= 11 && next === 110) {
    var val$1 = stringToBigInt(this.input.slice(start, this.pos));
    ++this.pos;
    if (isIdentifierStart(this.fullCharCodeAtPos())) {
      this.raise(this.pos, "Identifier directly after number");
    }
    return this.finishToken(types$1.num, val$1);
  }
  if (octal && /[89]/.test(this.input.slice(start, this.pos))) {
    octal = false;
  }
  if (next === 46 && !octal) {
    ++this.pos;
    this.readInt(10);
    next = this.input.charCodeAt(this.pos);
  }
  if ((next === 69 || next === 101) && !octal) {
    next = this.input.charCodeAt(++this.pos);
    if (next === 43 || next === 45) {
      ++this.pos;
    }
    if (this.readInt(10) === null) {
      this.raise(start, "Invalid number");
    }
  }
  if (isIdentifierStart(this.fullCharCodeAtPos())) {
    this.raise(this.pos, "Identifier directly after number");
  }
  var val = stringToNumber(this.input.slice(start, this.pos), octal);
  return this.finishToken(types$1.num, val);
};
pp.readCodePoint = function() {
  var ch = this.input.charCodeAt(this.pos), code;
  if (ch === 123) {
    if (this.options.ecmaVersion < 6) {
      this.unexpected();
    }
    var codePos = ++this.pos;
    code = this.readHexChar(this.input.indexOf("}", this.pos) - this.pos);
    ++this.pos;
    if (code > 1114111) {
      this.invalidStringToken(codePos, "Code point out of bounds");
    }
  } else {
    code = this.readHexChar(4);
  }
  return code;
};
pp.readString = function(quote) {
  var out2 = "", chunkStart = ++this.pos;
  for (; ; ) {
    if (this.pos >= this.input.length) {
      this.raise(this.start, "Unterminated string constant");
    }
    var ch = this.input.charCodeAt(this.pos);
    if (ch === quote) {
      break;
    }
    if (ch === 92) {
      out2 += this.input.slice(chunkStart, this.pos);
      out2 += this.readEscapedChar(false);
      chunkStart = this.pos;
    } else if (ch === 8232 || ch === 8233) {
      if (this.options.ecmaVersion < 10) {
        this.raise(this.start, "Unterminated string constant");
      }
      ++this.pos;
      if (this.options.locations) {
        this.curLine++;
        this.lineStart = this.pos;
      }
    } else {
      if (isNewLine(ch)) {
        this.raise(this.start, "Unterminated string constant");
      }
      ++this.pos;
    }
  }
  out2 += this.input.slice(chunkStart, this.pos++);
  return this.finishToken(types$1.string, out2);
};
var INVALID_TEMPLATE_ESCAPE_ERROR = {};
pp.tryReadTemplateToken = function() {
  this.inTemplateElement = true;
  try {
    this.readTmplToken();
  } catch (err2) {
    if (err2 === INVALID_TEMPLATE_ESCAPE_ERROR) {
      this.readInvalidTemplateToken();
    } else {
      throw err2;
    }
  }
  this.inTemplateElement = false;
};
pp.invalidStringToken = function(position, message) {
  if (this.inTemplateElement && this.options.ecmaVersion >= 9) {
    throw INVALID_TEMPLATE_ESCAPE_ERROR;
  } else {
    this.raise(position, message);
  }
};
pp.readTmplToken = function() {
  var out2 = "", chunkStart = this.pos;
  for (; ; ) {
    if (this.pos >= this.input.length) {
      this.raise(this.start, "Unterminated template");
    }
    var ch = this.input.charCodeAt(this.pos);
    if (ch === 96 || ch === 36 && this.input.charCodeAt(this.pos + 1) === 123) {
      if (this.pos === this.start && (this.type === types$1.template || this.type === types$1.invalidTemplate)) {
        if (ch === 36) {
          this.pos += 2;
          return this.finishToken(types$1.dollarBraceL);
        } else {
          ++this.pos;
          return this.finishToken(types$1.backQuote);
        }
      }
      out2 += this.input.slice(chunkStart, this.pos);
      return this.finishToken(types$1.template, out2);
    }
    if (ch === 92) {
      out2 += this.input.slice(chunkStart, this.pos);
      out2 += this.readEscapedChar(true);
      chunkStart = this.pos;
    } else if (isNewLine(ch)) {
      out2 += this.input.slice(chunkStart, this.pos);
      ++this.pos;
      switch (ch) {
        case 13:
          if (this.input.charCodeAt(this.pos) === 10) {
            ++this.pos;
          }
        case 10:
          out2 += "\n";
          break;
        default:
          out2 += String.fromCharCode(ch);
          break;
      }
      if (this.options.locations) {
        ++this.curLine;
        this.lineStart = this.pos;
      }
      chunkStart = this.pos;
    } else {
      ++this.pos;
    }
  }
};
pp.readInvalidTemplateToken = function() {
  for (; this.pos < this.input.length; this.pos++) {
    switch (this.input[this.pos]) {
      case "\\":
        ++this.pos;
        break;
      case "$":
        if (this.input[this.pos + 1] !== "{") {
          break;
        }
      // fall through
      case "`":
        return this.finishToken(types$1.invalidTemplate, this.input.slice(this.start, this.pos));
      case "\r":
        if (this.input[this.pos + 1] === "\n") {
          ++this.pos;
        }
      // fall through
      case "\n":
      case "\u2028":
      case "\u2029":
        ++this.curLine;
        this.lineStart = this.pos + 1;
        break;
    }
  }
  this.raise(this.start, "Unterminated template");
};
pp.readEscapedChar = function(inTemplate) {
  var ch = this.input.charCodeAt(++this.pos);
  ++this.pos;
  switch (ch) {
    case 110:
      return "\n";
    // 'n' -> '\n'
    case 114:
      return "\r";
    // 'r' -> '\r'
    case 120:
      return String.fromCharCode(this.readHexChar(2));
    // 'x'
    case 117:
      return codePointToString(this.readCodePoint());
    // 'u'
    case 116:
      return "	";
    // 't' -> '\t'
    case 98:
      return "\b";
    // 'b' -> '\b'
    case 118:
      return "\v";
    // 'v' -> '\u000b'
    case 102:
      return "\f";
    // 'f' -> '\f'
    case 13:
      if (this.input.charCodeAt(this.pos) === 10) {
        ++this.pos;
      }
    // '\r\n'
    case 10:
      if (this.options.locations) {
        this.lineStart = this.pos;
        ++this.curLine;
      }
      return "";
    case 56:
    case 57:
      if (this.strict) {
        this.invalidStringToken(
          this.pos - 1,
          "Invalid escape sequence"
        );
      }
      if (inTemplate) {
        var codePos = this.pos - 1;
        this.invalidStringToken(
          codePos,
          "Invalid escape sequence in template string"
        );
      }
    default:
      if (ch >= 48 && ch <= 55) {
        var octalStr = this.input.substr(this.pos - 1, 3).match(/^[0-7]+/)[0];
        var octal = parseInt(octalStr, 8);
        if (octal > 255) {
          octalStr = octalStr.slice(0, -1);
          octal = parseInt(octalStr, 8);
        }
        this.pos += octalStr.length - 1;
        ch = this.input.charCodeAt(this.pos);
        if ((octalStr !== "0" || ch === 56 || ch === 57) && (this.strict || inTemplate)) {
          this.invalidStringToken(
            this.pos - 1 - octalStr.length,
            inTemplate ? "Octal literal in template string" : "Octal literal in strict mode"
          );
        }
        return String.fromCharCode(octal);
      }
      if (isNewLine(ch)) {
        if (this.options.locations) {
          this.lineStart = this.pos;
          ++this.curLine;
        }
        return "";
      }
      return String.fromCharCode(ch);
  }
};
pp.readHexChar = function(len) {
  var codePos = this.pos;
  var n = this.readInt(16, len);
  if (n === null) {
    this.invalidStringToken(codePos, "Bad character escape sequence");
  }
  return n;
};
pp.readWord1 = function() {
  this.containsEsc = false;
  var word = "", first = true, chunkStart = this.pos;
  var astral = this.options.ecmaVersion >= 6;
  while (this.pos < this.input.length) {
    var ch = this.fullCharCodeAtPos();
    if (isIdentifierChar(ch, astral)) {
      this.pos += ch <= 65535 ? 1 : 2;
    } else if (ch === 92) {
      this.containsEsc = true;
      word += this.input.slice(chunkStart, this.pos);
      var escStart = this.pos;
      if (this.input.charCodeAt(++this.pos) !== 117) {
        this.invalidStringToken(this.pos, "Expecting Unicode escape sequence \\uXXXX");
      }
      ++this.pos;
      var esc = this.readCodePoint();
      if (!(first ? isIdentifierStart : isIdentifierChar)(esc, astral)) {
        this.invalidStringToken(escStart, "Invalid Unicode escape");
      }
      word += codePointToString(esc);
      chunkStart = this.pos;
    } else {
      break;
    }
    first = false;
  }
  return word + this.input.slice(chunkStart, this.pos);
};
pp.readWord = function() {
  var word = this.readWord1();
  var type = types$1.name;
  if (this.keywords.test(word)) {
    type = keywords[word];
  }
  return this.finishToken(type, word);
};
var version = "8.19.0";
Parser.acorn = {
  Parser,
  version,
  defaultOptions,
  Position,
  SourceLocation,
  getLineInfo,
  Node,
  TokenType,
  tokTypes: types$1,
  keywordTypes: keywords,
  TokContext,
  tokContexts: types,
  isIdentifierChar,
  isIdentifierStart,
  Token,
  isNewLine,
  lineBreak,
  lineBreakG,
  nonASCIIwhitespace
};
function parse3(input, options) {
  return Parser.parse(input, options);
}

// node_modules/.pnpm/acorn-walk@8.3.5/node_modules/acorn-walk/dist/walk.mjs
function simple(node, visitors, baseVisitor, state, override) {
  if (!baseVisitor) {
    baseVisitor = base;
  }
  (function c(node2, st, override2) {
    var type = override2 || node2.type;
    visitNode(baseVisitor, type, node2, st, c);
    if (visitors[type]) {
      visitors[type](node2, st);
    }
  })(node, state, override);
}
function full(node, callback, baseVisitor, state, override) {
  if (!baseVisitor) {
    baseVisitor = base;
  }
  var last;
  (function c(node2, st, override2) {
    var type = override2 || node2.type;
    visitNode(baseVisitor, type, node2, st, c);
    if (last !== node2) {
      callback(node2, st, type);
      last = node2;
    }
  })(node, state, override);
}
function skipThrough(node, st, c) {
  c(node, st);
}
function ignore(_node, _st, _c) {
}
function visitNode(baseVisitor, type, node, st, c) {
  if (baseVisitor[type] == null) {
    throw new Error("No walker function defined for node type " + type);
  }
  baseVisitor[type](node, st, c);
}
var base = {};
base.Program = base.BlockStatement = base.StaticBlock = function(node, st, c) {
  for (var i2 = 0, list2 = node.body; i2 < list2.length; i2 += 1) {
    var stmt = list2[i2];
    c(stmt, st, "Statement");
  }
};
base.Statement = skipThrough;
base.EmptyStatement = ignore;
base.ExpressionStatement = base.ParenthesizedExpression = base.ChainExpression = function(node, st, c) {
  return c(node.expression, st, "Expression");
};
base.IfStatement = function(node, st, c) {
  c(node.test, st, "Expression");
  c(node.consequent, st, "Statement");
  if (node.alternate) {
    c(node.alternate, st, "Statement");
  }
};
base.LabeledStatement = function(node, st, c) {
  return c(node.body, st, "Statement");
};
base.BreakStatement = base.ContinueStatement = ignore;
base.WithStatement = function(node, st, c) {
  c(node.object, st, "Expression");
  c(node.body, st, "Statement");
};
base.SwitchStatement = function(node, st, c) {
  c(node.discriminant, st, "Expression");
  for (var i2 = 0, list2 = node.cases; i2 < list2.length; i2 += 1) {
    var cs = list2[i2];
    c(cs, st);
  }
};
base.SwitchCase = function(node, st, c) {
  if (node.test) {
    c(node.test, st, "Expression");
  }
  for (var i2 = 0, list2 = node.consequent; i2 < list2.length; i2 += 1) {
    var cons = list2[i2];
    c(cons, st, "Statement");
  }
};
base.ReturnStatement = base.YieldExpression = base.AwaitExpression = function(node, st, c) {
  if (node.argument) {
    c(node.argument, st, "Expression");
  }
};
base.ThrowStatement = base.SpreadElement = function(node, st, c) {
  return c(node.argument, st, "Expression");
};
base.TryStatement = function(node, st, c) {
  c(node.block, st, "Statement");
  if (node.handler) {
    c(node.handler, st);
  }
  if (node.finalizer) {
    c(node.finalizer, st, "Statement");
  }
};
base.CatchClause = function(node, st, c) {
  if (node.param) {
    c(node.param, st, "Pattern");
  }
  c(node.body, st, "Statement");
};
base.WhileStatement = base.DoWhileStatement = function(node, st, c) {
  c(node.test, st, "Expression");
  c(node.body, st, "Statement");
};
base.ForStatement = function(node, st, c) {
  if (node.init) {
    c(node.init, st, "ForInit");
  }
  if (node.test) {
    c(node.test, st, "Expression");
  }
  if (node.update) {
    c(node.update, st, "Expression");
  }
  c(node.body, st, "Statement");
};
base.ForInStatement = base.ForOfStatement = function(node, st, c) {
  c(node.left, st, "ForInit");
  c(node.right, st, "Expression");
  c(node.body, st, "Statement");
};
base.ForInit = function(node, st, c) {
  if (node.type === "VariableDeclaration") {
    c(node, st);
  } else {
    c(node, st, "Expression");
  }
};
base.DebuggerStatement = ignore;
base.FunctionDeclaration = function(node, st, c) {
  return c(node, st, "Function");
};
base.VariableDeclaration = function(node, st, c) {
  for (var i2 = 0, list2 = node.declarations; i2 < list2.length; i2 += 1) {
    var decl = list2[i2];
    c(decl, st);
  }
};
base.VariableDeclarator = function(node, st, c) {
  c(node.id, st, "Pattern");
  if (node.init) {
    c(node.init, st, "Expression");
  }
};
base.Function = function(node, st, c) {
  if (node.id) {
    c(node.id, st, "Pattern");
  }
  for (var i2 = 0, list2 = node.params; i2 < list2.length; i2 += 1) {
    var param = list2[i2];
    c(param, st, "Pattern");
  }
  c(node.body, st, node.expression ? "Expression" : "Statement");
};
base.Pattern = function(node, st, c) {
  if (node.type === "Identifier") {
    c(node, st, "VariablePattern");
  } else if (node.type === "MemberExpression") {
    c(node, st, "MemberPattern");
  } else {
    c(node, st);
  }
};
base.VariablePattern = ignore;
base.MemberPattern = skipThrough;
base.RestElement = function(node, st, c) {
  return c(node.argument, st, "Pattern");
};
base.ArrayPattern = function(node, st, c) {
  for (var i2 = 0, list2 = node.elements; i2 < list2.length; i2 += 1) {
    var elt = list2[i2];
    if (elt) {
      c(elt, st, "Pattern");
    }
  }
};
base.ObjectPattern = function(node, st, c) {
  for (var i2 = 0, list2 = node.properties; i2 < list2.length; i2 += 1) {
    var prop = list2[i2];
    if (prop.type === "Property") {
      if (prop.computed) {
        c(prop.key, st, "Expression");
      }
      c(prop.value, st, "Pattern");
    } else if (prop.type === "RestElement") {
      c(prop.argument, st, "Pattern");
    }
  }
};
base.Expression = skipThrough;
base.ThisExpression = base.Super = base.MetaProperty = ignore;
base.ArrayExpression = function(node, st, c) {
  for (var i2 = 0, list2 = node.elements; i2 < list2.length; i2 += 1) {
    var elt = list2[i2];
    if (elt) {
      c(elt, st, "Expression");
    }
  }
};
base.ObjectExpression = function(node, st, c) {
  for (var i2 = 0, list2 = node.properties; i2 < list2.length; i2 += 1) {
    var prop = list2[i2];
    c(prop, st);
  }
};
base.FunctionExpression = base.ArrowFunctionExpression = base.FunctionDeclaration;
base.SequenceExpression = function(node, st, c) {
  for (var i2 = 0, list2 = node.expressions; i2 < list2.length; i2 += 1) {
    var expr = list2[i2];
    c(expr, st, "Expression");
  }
};
base.TemplateLiteral = function(node, st, c) {
  for (var i2 = 0, list2 = node.quasis; i2 < list2.length; i2 += 1) {
    var quasi = list2[i2];
    c(quasi, st);
  }
  for (var i$1 = 0, list$1 = node.expressions; i$1 < list$1.length; i$1 += 1) {
    var expr = list$1[i$1];
    c(expr, st, "Expression");
  }
};
base.TemplateElement = ignore;
base.UnaryExpression = base.UpdateExpression = function(node, st, c) {
  c(node.argument, st, "Expression");
};
base.BinaryExpression = base.LogicalExpression = function(node, st, c) {
  c(node.left, st, "Expression");
  c(node.right, st, "Expression");
};
base.AssignmentExpression = base.AssignmentPattern = function(node, st, c) {
  c(node.left, st, "Pattern");
  c(node.right, st, "Expression");
};
base.ConditionalExpression = function(node, st, c) {
  c(node.test, st, "Expression");
  c(node.consequent, st, "Expression");
  c(node.alternate, st, "Expression");
};
base.NewExpression = base.CallExpression = function(node, st, c) {
  c(node.callee, st, "Expression");
  if (node.arguments) {
    for (var i2 = 0, list2 = node.arguments; i2 < list2.length; i2 += 1) {
      var arg = list2[i2];
      c(arg, st, "Expression");
    }
  }
};
base.MemberExpression = function(node, st, c) {
  c(node.object, st, "Expression");
  if (node.computed) {
    c(node.property, st, "Expression");
  }
};
base.ExportNamedDeclaration = base.ExportDefaultDeclaration = function(node, st, c) {
  if (node.declaration) {
    c(node.declaration, st, node.type === "ExportNamedDeclaration" || node.declaration.id ? "Statement" : "Expression");
  }
  if (node.source) {
    c(node.source, st, "Expression");
  }
  if (node.attributes) {
    for (var i2 = 0, list2 = node.attributes; i2 < list2.length; i2 += 1) {
      var attr = list2[i2];
      c(attr, st);
    }
  }
};
base.ExportAllDeclaration = function(node, st, c) {
  if (node.exported) {
    c(node.exported, st);
  }
  c(node.source, st, "Expression");
  if (node.attributes) {
    for (var i2 = 0, list2 = node.attributes; i2 < list2.length; i2 += 1) {
      var attr = list2[i2];
      c(attr, st);
    }
  }
};
base.ImportAttribute = function(node, st, c) {
  c(node.value, st, "Expression");
};
base.ImportDeclaration = function(node, st, c) {
  for (var i2 = 0, list2 = node.specifiers; i2 < list2.length; i2 += 1) {
    var spec = list2[i2];
    c(spec, st);
  }
  c(node.source, st, "Expression");
  if (node.attributes) {
    for (var i$1 = 0, list$1 = node.attributes; i$1 < list$1.length; i$1 += 1) {
      var attr = list$1[i$1];
      c(attr, st);
    }
  }
};
base.ImportExpression = function(node, st, c) {
  c(node.source, st, "Expression");
  if (node.options) {
    c(node.options, st, "Expression");
  }
};
base.ImportSpecifier = base.ImportDefaultSpecifier = base.ImportNamespaceSpecifier = base.Identifier = base.PrivateIdentifier = base.Literal = ignore;
base.TaggedTemplateExpression = function(node, st, c) {
  c(node.tag, st, "Expression");
  c(node.quasi, st, "Expression");
};
base.ClassDeclaration = base.ClassExpression = function(node, st, c) {
  return c(node, st, "Class");
};
base.Class = function(node, st, c) {
  if (node.id) {
    c(node.id, st, "Pattern");
  }
  if (node.superClass) {
    c(node.superClass, st, "Expression");
  }
  c(node.body, st);
};
base.ClassBody = function(node, st, c) {
  for (var i2 = 0, list2 = node.body; i2 < list2.length; i2 += 1) {
    var elt = list2[i2];
    c(elt, st);
  }
};
base.MethodDefinition = base.PropertyDefinition = base.Property = function(node, st, c) {
  if (node.computed) {
    c(node.key, st, "Expression");
  }
  if (node.value) {
    c(node.value, st, "Expression");
  }
};

// src/lint.ts
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import path3 from "node:path";
import vm from "node:vm";
var PRE = /^\s*(#|\/\/@)(include|includepath|target|targetengine|script|strict|engine)\b/;
var INCLUDE = /^\s*(#|\/\/@)include\s+["']?([^"']+?)["']?\s*;?\s*$/;
var KEYWORDS = new Set(
  "break case catch continue debugger default delete do else finally for function if in instanceof new return switch this throw try typeof var void while with null true false".split(" ")
);
var FUTURE = new Set(
  "abstract boolean byte char class const double enum export extends final float goto implements import int interface long native package private protected public short static super synchronized throws transient volatile".split(" ")
);
var ES5_METHODS = {
  forEach: "a for loop",
  map: "a for loop",
  filter: "a for loop",
  reduce: "a for loop",
  reduceRight: "a for loop",
  some: "a for loop",
  every: "a for loop",
  find: "a for loop",
  findIndex: "a for loop",
  includes: "indexOf on strings, a loop on arrays",
  startsWith: "s.indexOf(x) === 0",
  endsWith: "s.slice(-x.length) === x",
  trim: 's.replace(/^\\s+|\\s+$/g, "")',
  trimStart: 's.replace(/^\\s+/, "")',
  trimEnd: 's.replace(/\\s+$/, "")',
  padStart: "a while loop",
  padEnd: "a while loop",
  repeat: "a loop",
  bind: "a closure: var self = this; function () { self.f(); }"
};
var OBJECT_STATICS = /* @__PURE__ */ new Set(["keys", "assign", "entries", "values", "create", "defineProperty", "defineProperties", "freeze", "getPrototypeOf", "getOwnPropertyNames", "fromEntries"]);
var ARRAY_STATICS = /* @__PURE__ */ new Set(["isArray", "from", "of"]);
var PROJECT_CALLS = /* @__PURE__ */ new Set(["save", "saveWithDialog", "close"]);
var APP_CALLS = /* @__PURE__ */ new Set(["quit", "newProject", "open"]);
var libMembers = null;
function aeMembers(libPath) {
  if (libMembers) return libMembers;
  const names = /* @__PURE__ */ new Set();
  try {
    const ast = parse3(blankPreprocessor(readFileSync(libPath, "utf8")), { ecmaVersion: "latest", allowReturnOutsideFunction: true });
    simple(ast, {
      AssignmentExpression(n) {
        const l = n.left;
        if (l.type === "MemberExpression" && !l.computed && l.object.type === "Identifier" && l.object.name === "A") names.add(l.property.name);
      }
    });
  } catch {
  }
  libMembers = names;
  return names;
}
function suggest(name, pool2) {
  let best = null;
  let bestD = Infinity;
  for (const cand of pool2) {
    if (cand.startsWith("_")) continue;
    const d = cand.toLowerCase() === name.toLowerCase() ? 0 : distance(name, cand);
    if (d < bestD) {
      bestD = d;
      best = cand;
    }
  }
  return best !== null && bestD <= Math.max(2, Math.floor(name.length / 3)) ? best : null;
}
function distance(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i2 = 1; i2 <= a.length; i2++) {
    let prev = dp[0];
    dp[0] = i2;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i2 - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
function blankPreprocessor(src) {
  return src.split("\n").map((l) => PRE.test(l) ? "" : l).join("\n");
}
function lint(src, libPath) {
  const hasOtherIncludes = src.split("\n").some((l) => {
    const m = INCLUDE.exec(l);
    return m !== null && path3.basename(m[2]) !== "lib.jsx";
  });
  const code = blankPreprocessor(src);
  let ast;
  try {
    ast = parse3(code, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, allowHashBang: false, locations: true });
  } catch (e) {
    const se = e;
    const msg = String(se.message).replace(/\s*\(\d+:\d+\)$/, "");
    return [{ line: se.loc?.line ?? 1, level: "error", msg: "SYNTAX " + msg }];
  }
  const found = [];
  const at2 = (n, level, msg) => found.push({ line: n.loc.start.line, level, msg });
  const assignedProto = /* @__PURE__ */ new Set();
  const assignedStatic = /* @__PURE__ */ new Set();
  const aeAssigned = /* @__PURE__ */ new Set();
  const declared = /* @__PURE__ */ new Set();
  const arrayVars = /* @__PURE__ */ new Set();
  const forHeaderConst = /* @__PURE__ */ new Set();
  full(ast, (n) => {
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && !n.left.computed) {
      const l = n.left;
      const obj = l.object;
      if (obj.type === "MemberExpression" && !obj.computed && obj.property.name === "prototype") assignedProto.add(l.property.name);
      if (obj.type === "Identifier") {
        assignedStatic.add(obj.name + "." + l.property.name);
        if (obj.name === "AE") aeAssigned.add(l.property.name);
      }
    }
    if (n.type === "AssignmentExpression" && n.left.type === "Identifier") declared.add(n.left.name);
    if (n.type === "VariableDeclarator" && n.id.type === "Identifier") {
      declared.add(n.id.name);
      if (n.init && isArrayish(n.init)) arrayVars.add(n.id.name);
    }
    if ((n.type === "FunctionDeclaration" || n.type === "FunctionExpression") && n.id) declared.add(n.id.name);
    if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") {
      for (const p of n.params) if (p.type === "Identifier") declared.add(p.name);
    }
    if (n.type === "ForStatement" && n.init?.type === "VariableDeclaration" && n.init.kind === "const") forHeaderConst.add(n.init);
    if ((n.type === "ForInStatement" || n.type === "ForOfStatement") && n.left.type === "VariableDeclaration" && n.left.kind === "const") forHeaderConst.add(n.left);
  });
  const members = libPath && !declared.has("AE") ? aeMembers(libPath) : /* @__PURE__ */ new Set();
  full(ast, (n) => {
    const list2 = n.type === "Program" || n.type === "BlockStatement" ? n.body : n.type === "SwitchCase" ? n.consequent : void 0;
    if (!list2) return;
    for (let i2 = 1; i2 < list2.length; i2++) {
      const prev = list2[i2 - 1];
      const cur = list2[i2];
      const op = code.slice(cur.start, cur.start + 2);
      if (cur.type !== "ExpressionStatement" || op !== "++" && op !== "--") continue;
      if (/[;}]/.test(code[prev.end - 1]) || ["ReturnStatement", "BreakStatement", "ContinueStatement", "EmptyStatement"].includes(prev.type)) continue;
      at2(cur, "error", `line starts with ${op} after a statement without a semicolon: ExtendScript reads it as a postfix ${op} on the line before ("Expected: ;"): end that line with ;`);
    }
  });
  full(ast, (n) => {
    switch (n.type) {
      case "ArrowFunctionExpression":
        return at2(n, "error", "arrow function (ES6): use function (x) { return ...; }");
      case "TemplateLiteral":
        return at2(n, "error", 'template literal (ES6): use "a" + b');
      case "ClassDeclaration":
      case "ClassExpression":
        return at2(n, "error", "class (ES6): use a constructor function and its prototype");
      case "SpreadElement":
        return at2(n, "error", "spread ... (ES6): use f.apply(null, arr) or arr.concat(other)");
      case "RestElement":
        return at2(n, "error", "rest parameter ... (ES6): use arguments");
      case "ForOfStatement":
        return at2(n, "error", "for...of (ES6): use for (var i = 0; i < a.length; i++)");
      case "ChainExpression":
        return at2(n, "error", "optional chaining ?. (ES2020): test for null explicitly");
      case "AwaitExpression":
        return at2(n, "error", "await: not in ExtendScript");
      case "YieldExpression":
        return at2(n, "error", "yield (ES6 generator): not in ExtendScript");
      case "ObjectPattern":
      case "ArrayPattern":
        return at2(n, "error", "destructuring (ES6): assign each value separately");
      case "AssignmentPattern":
        return at2(n, "error", "default parameter value (ES6): use if (x === undefined) { x = ...; }");
      case "MetaProperty":
      case "ImportExpression":
        return at2(n, "error", n.type === "MetaProperty" ? "new.target / import.meta: not in ExtendScript" : "import(): not in ExtendScript");
      case "CatchClause":
        if (!n.param) at2(n, "error", "catch without a binding (ES2019): write catch (e)");
        return;
      case "VariableDeclaration":
        if (n.kind === "let") at2(n, "error", "let (ES6): use var");
        else if (n.kind === "const") {
          if (forHeaderConst.has(n)) at2(n, "error", "const in a for (...) header is a syntax error in ExtendScript: use var");
          else at2(n, "warning", "const works in ExtendScript, but reassigning it is silently ignored: prefer var");
        }
        return;
      case "FunctionDeclaration":
      case "FunctionExpression":
        if (n.async) at2(n, "error", "async function: not in ExtendScript");
        if (n.generator) at2(n, "error", "generator function* (ES6): not in ExtendScript");
        return;
      case "BinaryExpression":
        if (n.operator === "**") at2(n, "error", "** (ES2016): use Math.pow(a, b)");
        else if (n.operator === "+" && (isStringy(n.left) && isVector(n.right) || isStringy(n.right) && isVector(n.left)))
          at2(n, "warning", '"text" + an array value throws "invalid numeric result" in ExtendScript (+ is overloaded for arrays): use AE.str(v) or v.join(",")');
        return;
      case "LogicalExpression":
        if (n.operator === "??") at2(n, "error", "?? (ES2020): use (x !== undefined && x !== null ? x : y)");
        return;
      case "AssignmentExpression":
        if (n.operator === "=" && n.left.type === "MemberExpression" && !n.left.computed && n.left.property.name === "expression") exprRule(n.right);
        if (n.operator === "**=") at2(n, "error", "**= (ES2016): use x = Math.pow(x, y)");
        else if (n.operator === "??=" || n.operator === "||=" || n.operator === "&&=") at2(n, "error", n.operator + " (ES2021): write the assignment out");
        return;
      case "Literal":
        if (n.regex && /[^gim]/.test(n.regex.flags)) at2(n, "error", "regex flag /" + n.regex.flags.replace(/[gim]/g, "") + " (ES6+): ExtendScript knows only g, i, m");
        else if (n.bigint !== void 0) at2(n, "error", "BigInt literal: not in ExtendScript");
        else if (typeof n.value === "number" && typeof n.raw === "string" && n.raw.includes("_")) at2(n, "error", "numeric separator 1_000 (ES2021): write 1000");
        return;
      case "Identifier":
        if (FUTURE.has(n.name)) at2(n, "error", `'${n.name}' is a reserved word in ExtendScript ("Illegal use of reserved word"): rename it`);
        else if (n.name === "JSON" && !declared.has("JSON") && !hasOtherIncludes) at2(n, "warning", "JSON is undefined in ExtendScript: use AE.str(v) to turn values into text");
        return;
      case "ObjectExpression":
        for (const p of n.properties) {
          if (p.type !== "Property") continue;
          if (p.kind === "get" || p.kind === "set") at2(p, "error", "getter/setter in an object literal: not in ExtendScript");
          else if (p.method) at2(p, "error", "method shorthand (ES6): write name: function () { ... }");
          else if (p.shorthand) at2(p, "error", `shorthand property {${p.key.name}} (ES6): write {${p.key.name}: ${p.key.name}}`);
          else if (p.computed) at2(p, "error", "computed key [k] (ES6): create the object, then set o[k] = v");
          else if (p.key.type === "Identifier" && (KEYWORDS.has(p.key.name) || FUTURE.has(p.key.name)))
            at2(p, "error", `reserved word as an object key ("Illegal use of reserved word"): quote it: {"${p.key.name}": ...}`);
        }
        return;
      case "MemberExpression":
        return memberRules(n);
      case "CallExpression":
        return callRules(n);
    }
  });
  function memberRules(n) {
    if (n.computed || n.property.type !== "Identifier") return;
    const prop = n.property.name;
    const obj = n.object;
    if (KEYWORDS.has(prop) || FUTURE.has(prop)) {
      at2(n, "warning", `reserved word after a dot (.${prop}) works in AE 2026 but is a syntax error in older versions: o["${prop}"] works everywhere`);
    }
    if (obj.type === "Identifier" && obj.name === "AE" && members.size > 0 && !members.has(prop) && !aeAssigned.has(prop)) {
      const s2 = suggest(prop, members);
      at2(n, hasOtherIncludes ? "warning" : "error", `AE.${prop} does not exist in lib.jsx` + (s2 ? ` (did you mean AE.${s2}?)` : "") + ": see the API section of SKILL.md");
    }
    if (obj.type === "Identifier" && obj.name === "Object" && OBJECT_STATICS.has(prop) && !assignedStatic.has("Object." + prop)) {
      at2(n, "warning", `Object.${prop} is undefined in ExtendScript: use a for (var k in o) loop`);
    }
    if (obj.type === "Identifier" && obj.name === "Array" && ARRAY_STATICS.has(prop) && !assignedStatic.has("Array." + prop)) {
      at2(n, "warning", `Array.${prop} is undefined in ExtendScript` + (prop === "isArray" ? ": use v instanceof Array" : ""));
    }
  }
  function exprRule(arg) {
    if (!arg || arg.type !== "Literal" || typeof arg.value !== "string" || arg.value === "") return;
    try {
      parse3(arg.value, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true });
    } catch (e) {
      const se = e;
      at2(arg, "warning", `expression syntax error: ${String(se.message).replace(/\s*\(\d+:\d+\)$/, "")} (line ${se.loc?.line ?? 1} of the expression)`);
    }
  }
  function callRules(n) {
    const c = n.callee;
    if (c.type !== "MemberExpression" || c.computed || c.property.type !== "Identifier") return;
    const prop = c.property.name;
    const obj = c.object;
    if (obj.type === "Identifier" && obj.name === "AE" && prop === "expr") exprRule(n.arguments[1]);
    if (prop === "executeCommand") return at2(n, "error", "app.executeCommand is forbidden: menu commands can open dialogs and act on whatever is selected (pitfall 2)");
    const isAE = obj.type === "Identifier" && (obj.name === "AE" || obj.name === "A");
    if (!isAE && Object.prototype.hasOwnProperty.call(ES5_METHODS, prop) && !assignedProto.has(prop)) {
      at2(n, "warning", `.${prop}() is undefined in ExtendScript (ES5+): use ${ES5_METHODS[prop]}`);
    }
    if ((prop === "indexOf" || prop === "lastIndexOf") && !assignedProto.has(prop) && (isArrayish(obj) || obj.type === "Identifier" && arrayVars.has(obj.name))) {
      at2(n, "warning", `Array ${prop}() is undefined in ExtendScript (strings have it, arrays don't): use a for loop`);
    }
    if (obj.type === "MemberExpression" && !obj.computed && obj.object.type === "Identifier" && obj.object.name === "app" && obj.property.name === "project" && PROJECT_CALLS.has(prop)) {
      at2(n, "warning", `app.project.${prop}() saves/closes the project: only when the user asked (use ae save)`);
    }
    if (obj.type === "Identifier" && obj.name === "app" && APP_CALLS.has(prop)) at2(n, "warning", `app.${prop}() closes or replaces the project`);
  }
  const seen = /* @__PURE__ */ new Set();
  return found.filter((f) => {
    const k = f.line + "\0" + f.msg;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.line - b.line || (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
}
function isStringy(n) {
  if (n.type === "Literal") return typeof n.value === "string";
  return n.type === "BinaryExpression" && n.operator === "+" && (isStringy(n.left) || isStringy(n.right));
}
var VECTOR_PROPS = /* @__PURE__ */ new Set(["position", "anchorPoint", "scale", "orientation", "pointOfInterest"]);
var VECTOR_TF = /* @__PURE__ */ new Set(["pos", "position", "anchor", "anchorPoint", "scale", "ADBE Position", "ADBE Anchor Point", "ADBE Scale"]);
var VECTOR_NAME = /^(ADBE (Position|Anchor Point|Scale|Orientation)|Position|Anchor Point|Scale|Color)$|(Rect|Ellipse|Star) (Size|Position)$|Color$/i;
var VECTOR_TEXT = /* @__PURE__ */ new Set(["fillColor", "strokeColor", "boxTextSize", "boxTextPos"]);
function isVector(n) {
  if (n.type === "MemberExpression" && !n.computed) {
    if (VECTOR_TEXT.has(n.property.name)) return true;
    return n.property.name === "value" && isVectorProp(n.object);
  }
  if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed)
    return (n.callee.property.name === "valueAtTime" || n.callee.property.name === "keyValue") && isVectorProp(n.callee.object);
  return false;
}
function isVectorProp(n) {
  if (n.type === "MemberExpression" && !n.computed) return VECTOR_PROPS.has(n.property.name);
  if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression" || n.callee.computed) return false;
  const arg = n.arguments[n.arguments.length - 1];
  if (!arg || arg.type !== "Literal" || typeof arg.value !== "string") return false;
  const fn = n.callee.property.name;
  if (fn === "tf") return VECTOR_TF.has(arg.value);
  return (fn === "property" || fn === "findProp") && VECTOR_NAME.test(arg.value) && !/^[XYZ] Position$/i.test(arg.value);
}
function isArrayish(n) {
  if (n.type === "ArrayExpression") return true;
  if (n.type === "NewExpression" && n.callee.type === "Identifier" && n.callee.name === "Array") return true;
  return n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed && n.callee.property.name === "split";
}
function check(src, label, libPath) {
  const lines = src.split("\n");
  const res = { errors: [], warnings: [] };
  for (const f of lint(src, libPath)) {
    const text = (lines[f.line - 1] ?? "").trim().slice(0, 160);
    const kind = f.msg.startsWith("SYNTAX ") ? "SYNTAX" : f.level === "error" ? "ERROR" : "warning";
    const msg = kind === "SYNTAX" ? f.msg.slice(7) : f.msg;
    (f.level === "error" ? res.errors : res.warnings).push(`${label}:${f.line}: ${kind} ${msg}
    ${text}`);
  }
  return res;
}
function prep(input, output, libPath, showWarnings = true) {
  const src = readFileSync(input, "utf8").replace(/^﻿/, "");
  const { errors, warnings } = check(src, path3.basename(input), libPath);
  if (showWarnings) for (const w of warnings) process.stderr.write(w + "\n");
  if (errors.length) {
    for (const e of errors) process.stderr.write(e + "\n");
    return false;
  }
  const dir = path3.dirname(path3.resolve(input));
  const res = src.split("\n").map((l) => {
    const m = INCLUDE.exec(l);
    if (!m) return l;
    const p = path3.isAbsolute(m[2]) ? m[2] : path3.resolve(dir, m[2]);
    if (path3.basename(p) === "lib.jsx" && (p === libPath || exists(p) && realpathSync(p) === realpathSync(libPath))) return "";
    return '#include "' + p + '"';
  }).join("\n");
  writeFileSync(output, res);
  return true;
}
function isExpr(code) {
  try {
    new vm.Script("(function(){return (" + code + "\n)})");
    return true;
  } catch {
    return false;
  }
}
function evalScript(code) {
  const show = (expr2) => `var __r = (${expr2}); if (__r !== undefined) { log(__r); }`;
  if (isExpr(code)) return show(code + "\n") + "\n";
  let body;
  try {
    body = parse3(code, { ecmaVersion: "latest", allowReturnOutsideFunction: true }).body;
  } catch {
    return code + "\n";
  }
  const last = body[body.length - 1];
  let expr = null;
  if (last?.type === "ExpressionStatement" && !last.directive) expr = last.expression;
  else if (last?.type === "ReturnStatement" && last.argument) expr = last.argument;
  if (!expr) return code + "\n";
  return code.slice(0, last.start) + show(code.slice(expr.start, expr.end)) + code.slice(last.end) + "\n";
}

// src/runner.ts
var EVENT_TIMEOUT = 100;
function doScript(file) {
  const lines = [
    "on run argv",
    `if application "${aeApp().replace(/["\\]/g, "\\$&")}" is running then`,
    `with timeout of ${EVENT_TIMEOUT} seconds`,
    "tell application (item 2 of argv) to \xABevent miscfile\xBB (item 1 of argv)",
    "end timeout",
    'return "true"',
    "end if",
    'return "false"',
    "end run"
  ];
  return [...lines.flatMap((l) => ["-e", l]), file, aeApp()];
}
function aeRunning() {
  const r = run("osascript", ["-e", `application "${aeApp().replace(/["\\]/g, "\\$&")}" is running`]);
  return r.stdout.trim() === "true";
}
function pngDone(p) {
  let fd = -1;
  try {
    const size = statSync2(p).size;
    if (size < 8) return false;
    fd = openSync(p, "r");
    const b = Buffer.alloc(8);
    readSync(fd, b, 0, 8, size - 8);
    return b.toString("hex") === "49454e44ae426082";
  } catch {
    return false;
  } finally {
    if (fd >= 0) closeSync(fd);
  }
}
async function waitPngs(timeoutSec, paths) {
  if (!paths.length) return 0;
  const start = Date.now();
  let first = -1;
  for (; ; ) {
    const missing = paths.filter((p) => !pngDone(p));
    if (first < 0) first = missing.length;
    if (!missing.length) {
      if (DEBUG) err(`ae: PNGs: ${first} of ${paths.length} missing at first check, all ready after ${Math.floor((Date.now() - start) / 1e3)}s`);
      return 0;
    }
    if (Date.now() - start >= timeoutSec * 1e3) {
      err(`ae: timeout: ${missing.length} of ${paths.length} PNG(s) still missing after ${+timeoutSec.toFixed(1)}s:`);
      for (const p of missing) err("  " + p);
      return 3;
    }
    await sleep(50);
  }
}
var PENDING = path4.join(WORK, "run", "pending.json");
function aePid() {
  return run("pgrep", ["-x", "After Effects"]).stdout.trim().split("\n")[0] ?? "";
}
async function waitPending(deadline) {
  let p;
  try {
    p = JSON.parse(readFileSync2(PENDING, "utf8"));
  } catch {
    return 0;
  }
  let warned = false;
  for (; ; ) {
    if (exists(p.log) || aePid() !== p.pid) {
      rmSync(PENDING, { force: true });
      return 0;
    }
    if (Date.now() >= deadline) {
      err(`ae: AE is still running an earlier script (${p.script}, started ${Math.round((Date.now() - p.since) / 1e3)}s ago); AE runs one script at a time. Try again when it is done.`);
      return 3;
    }
    if (!warned) {
      err(`ae: waiting for an earlier script to finish in AE (${p.script})...`);
      warned = true;
    }
    await sleep(200);
  }
}
async function runJsx(user, log, o) {
  need("osascript");
  if (!exists(LIB)) {
    err(`ae: lib.jsx not found next to ae (${LIB})`);
    return 2;
  }
  mkdirSync(path4.join(WORK, "run"), { recursive: true });
  const base2 = path4.basename(user).replace(/\.jsx$/, "");
  const prepped = path4.join(WORK, "run", base2 + ".prep.jsx");
  const combined = path4.join(WORK, "run", base2 + ".combined.jsx");
  if (!prep(user, prepped, LIB, !o.internal)) {
    err(`ae: ${user} failed the syntax/lint check; not run`);
    return 2;
  }
  const runLog = `${log}.${randomBytes(4).toString("hex")}`;
  const timeout = Math.min(o.timeout ?? RUN_TIMEOUT, o.deadline === void 0 ? Infinity : Math.max(0.1, (o.deadline - Date.now()) / 1e3));
  const start = Date.now();
  const pending = await waitPending(start + timeout * 1e3);
  if (pending) return pending;
  const lib = readFileSync2(LIB, "utf8");
  const offset2 = (lib.match(/\n/g)?.length ?? 0) + 1;
  if (o.diff) for (const f of [o.diff.before, o.diff.after]) rmSync(f, { force: true });
  const before = o.diff ? `AE._snapshotTo(${jsstr(o.diff.before)});` : "";
  const after = (o.exprCheck ? "AE._checkExprs();" : "") + (o.diff ? `AE._snapshotTo(${jsstr(o.diff.after)});` : "");
  writeFileSync2(
    combined,
    "try{" + lib + `AE._begin(${jsstr(runLog)}, ${jsstr(user)}, ${offset2}, ${jsstr(WORK)}, ${o.rollback === true});${before}AE.run(${jsstr(o.label)}, function (log) {
` + readFileSync2(prepped, "utf8") + `
}, {undo: ${o.undo}, silent: true});
${after}AE._end();
}catch(__e){var __f=new File(${jsstr(runLog)});__f.encoding="UTF-8";__f.lineFeed="Unix";__f.open("w");__f.write("ERR fatal (lib/wrapper): "+__e.message+" line "+__e.line+"\\n");__f.close();}
`
  );
  mkdirSync(path4.dirname(log), { recursive: true });
  rmSync(log, { force: true });
  const osa = spawn2("osascript", doScript(combined), { stdio: ["ignore", "pipe", "pipe"] });
  let osaOut = "";
  let osaErr = "";
  let osaStatus = null;
  osa.stdout.on("data", (d) => osaOut += d);
  osa.stderr.on("data", (d) => osaErr += d);
  osa.on("error", (e) => {
    osaErr += e.message;
    osaStatus = -1;
  });
  let osaDone = 0;
  osa.on("close", (code) => {
    osaStatus = code ?? -1;
    osaDone = Date.now();
  });
  let warned = false;
  try {
    while (!exists(runLog)) {
      if (osaStatus !== null) {
        if (osaStatus === 0 && osaOut.trim() === "false") {
          err(`ae: '${aeApp()}' is not running`);
          return 3;
        }
        if (osaStatus !== 0 && !/\(-1712\)/.test(osaErr)) {
          err(`ae: osascript failed: ${(osaOut + osaErr).trim()}`);
          return 3;
        }
        if (osaStatus === 0 && osaDone && Date.now() - osaDone > 2e3) {
          err(`ae: AE did not run the script: another script was still running in AE (click OK in its warning dialog). Not run: ${user}`);
          return 3;
        }
      }
      const waited = (Date.now() - start) / 1e3;
      if (waited >= timeout) {
        writeFileSync2(PENDING, JSON.stringify({ log: runLog, pid: aePid(), script: user, since: start }));
        err(`ae: no log after ${+timeout.toFixed(1)}s (${runLog}). AE busy, a modal dialog open in AE, or a macOS prompt to let this terminal control AE? combined script: ${combined}`);
        return 3;
      }
      if (!warned && waited >= 10) {
        err("ae: waiting for AE...");
        warned = true;
      }
      await sleep(osaStatus === null ? 20 : 200);
    }
  } finally {
    if (osaStatus === null) {
      osa.stdout.destroy();
      osa.stderr.destroy();
      osa.unref();
    }
  }
  renameSync(runLog, log);
  const text = readFileSync2(log, "utf8");
  const lines = text.split("\n");
  const failed = lines.some((l) => l.startsWith("ERR"));
  if (o.quiet) {
    if (failed) process.stderr.write(text);
  } else {
    process.stdout.write(text);
  }
  const pngs = lines.filter((l) => l.startsWith("PNG ")).map((l) => l.slice(4));
  if (pngs.length) {
    const left = o.deadline === void 0 ? Infinity : Math.max(0.1, (o.deadline - Date.now()) / 1e3);
    const code = await waitPngs(Math.min(o.snapTimeout ?? SNAP_TIMEOUT, left), pngs);
    if (code) return code;
    if (!o.quiet) err(`ae: ${pngs.length} PNG(s) ready`);
  }
  return failed ? 1 : 0;
}
async function runSnippet(dir, name, code, o) {
  const d = path4.join(WORK, dir);
  mkdirSync(d, { recursive: true });
  const f = path4.join(d, name + ".jsx");
  const log = path4.join(d, name + ".log");
  writeFileSync2(f, code);
  return { code: await runJsx(f, log, { internal: true, ...o }), log };
}
function readLog(log) {
  try {
    return readFileSync2(log, "utf8");
  } catch {
    return "";
  }
}

// src/commands/beats.ts
var USAGE = 'usage: ae beats "Comp" --layer "Music" [--from F] [--to F] [--top N] [--min-gap F] [--threshold 0.15] [--env] [--mark [--label 0-16]]\n       ae beats file.wav [--fps 25] [--offset F] [...]   (no AE: the file starts at comp frame --offset)';
function analyse(pl, o) {
  const from = Math.max(o.from ?? pl.inF, pl.inF);
  const to = Math.min(o.to ?? pl.outF, pl.outF);
  if (!(to > from)) die(`beats: nothing to analyse between frames ${from} and ${to} (the audio spans ${pl.inF}..${pl.outF})`);
  const srcFrom = Math.max(0, (from / pl.fps - pl.start) / pl.stretch);
  const srcDur = (to - from) / pl.fps / pl.stretch;
  const pre = Math.min(srcFrom, 0.5);
  const x = decodeMono(pl.file, srcFrom - pre, srcDur + pre);
  const toFrame = (t) => (pl.start + (srcFrom + t) * pl.stretch) * pl.fps;
  const nov = noveltyOf(x);
  const hits = onsets(x, { minGap: (o.minGap ?? 3) / pl.fps / pl.stretch, threshold: o.threshold }, nov).map((h) => ({ frame: Math.round(toFrame(h.t - pre)), strength: h.strength })).filter((h) => h.frame >= from && h.frame < to);
  const max = Math.max(0, ...hits.map((h) => h.strength));
  for (const h of hits) h.strength = max > 0 ? h.strength / max : 0;
  const body = x.subarray(Math.round(pre * SR));
  const env = o.env ? loudness(body, 1 / pl.fps / pl.stretch).map((db, i2) => ({ frame: Math.round(toFrame(i2 / pl.fps / pl.stretch)), db })) : [];
  const bpm = tempo(x, nov) / pl.stretch;
  return { from, to, hits, env, bpm: isNaN(bpm) ? NaN : Math.round(bpm * 10) / 10 };
}
async function cmdBeats(argv) {
  const p = parseArgs(argv, "beats", ["--layer", "--from", "--to", "--fps", "--offset", "--top", "--min-gap", "--threshold", "--label"], ["--env", "--mark"]);
  const target = p.pos[0];
  if (!target || p.pos.length > 1) die(USAGE);
  const threshold = str(p, "--threshold") ? Number(str(p, "--threshold")) : void 0;
  if (threshold !== void 0 && !(threshold > 0 && threshold < 1)) die("--threshold must be between 0 and 1");
  const opt2 = (name) => p.opts[name] === void 0 ? void 0 : int(p, name, 0);
  if (p.opts["--mark"] && !p.opts["--layer"]) die('beats: --mark puts markers on the audio layer: ae beats "Comp" --layer "Music" --mark');
  if (p.opts["--label"] !== void 0 && !p.opts["--mark"]) die("beats: --label goes with --mark");
  let pl;
  let where;
  if (!p.opts["--layer"]) {
    if (!isFile(target)) die(`beats: no such file '${target}' (for a layer in AE: ae beats "Comp" --layer "Music")`);
    const fps = str(p, "--fps") ? Number(str(p, "--fps")) : 25;
    if (!(fps > 0)) die("--fps must be a number > 0");
    const offset2 = int(p, "--offset", 0);
    const dur = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", target]).stdout.trim());
    if (!(dur > 0)) die(`beats: cannot read the length of ${target}`);
    pl = { file: target, fps, start: offset2 / fps, stretch: 1, inF: offset2, outF: Math.round(offset2 + dur * fps) };
    where = `frames at ${fps} fps, the file starting at frame ${offset2}`;
  } else {
    if (p.opts["--fps"] !== void 0 || p.opts["--offset"] !== void 0) die("beats: --fps/--offset are for a file; a layer's come from AE");
    const code = `var c = AE.comp(${jsstr(target)}), L = AE.layer(c, ${jsstr(str(p, "--layer"))}), s = L.source;
if (!s || !s.file) { throw new Error("layer '" + L.name + "' is not footage from a file"); }
if (!L.hasAudio) { throw new Error("layer '" + L.name + "' has no audio"); }
log("FILE " + s.file.fsName);
log("PLACE " + [c.frameRate, L.startTime, L.stretch, L.inPoint, L.outPoint, L.timeRemapEnabled ? 1 : 0, L.audioEnabled ? 1 : 0].join(" "));
`;
    const r = await runSnippet("beats", "beats", code, { undo: false, label: "ae beats", quiet: true });
    if (r.code) return r.code;
    const log = readLog(r.log).split("\n");
    const file = log.find((l) => l.startsWith("FILE "))?.slice(5) ?? "";
    const [fps, start, stretch, inP, outP, remap, on] = (log.find((l) => l.startsWith("PLACE "))?.slice(6) ?? "").split(" ").map(Number);
    if (!file || !(fps > 0)) die("beats: could not read the layer from AE");
    if (!isFile(file)) die(`beats: the layer's file is missing on disk: ${file}`);
    if (remap) err("ae: note: the layer has time remapping; frames assume it plays straight");
    if (!on) err("ae: note: the layer's audio is switched off in the comp");
    if (stretch < 0) die("beats: the layer is time-reversed (negative stretch)");
    pl = { file, fps, start, stretch: stretch / 100, inF: Math.round(inP * fps), outF: Math.round(outP * fps) };
    where = `frames of '${target}' (layer starts at ${Math.round(start * fps)}${stretch !== 100 ? `, stretch ${stretch}%` : ""})`;
  }
  const res = analyse(pl, { from: opt2("--from"), to: opt2("--to"), minGap: opt2("--min-gap"), threshold, env: !!p.opts["--env"] });
  let hits = res.hits;
  const top = opt2("--top");
  if (top !== void 0) hits = [...hits].sort((a, b) => b.strength - a.strength).slice(0, top).sort((a, b) => a.frame - b.frame);
  err(`ae: ${hits.length} onsets, ${where}, ${res.from}..${res.to}; strength 0..1 (1 = strongest here)`);
  if (!isNaN(res.bpm)) err(`ae: tempo ~${res.bpm} BPM, a beat every ${+(60 / res.bpm * pl.fps).toFixed(2)} frames (could also be half or double)`);
  for (const h of hits) out(`${String(h.frame).padStart(6)}  ${h.strength.toFixed(2)}  ${"#".repeat(Math.max(1, Math.round(h.strength * 20)))}`);
  if (p.opts["--env"]) {
    const max = Math.max(...res.env.map((e) => e.db));
    out("frame  dBFS  loudness");
    for (const e of res.env) out(`${String(e.frame).padStart(6)}  ${e.db.toFixed(1).padStart(5)}  ${"=".repeat(Math.max(0, Math.round((e.db - max + 40) / 2)))}`);
  }
  if (p.opts["--mark"] && hits.length) return markBeats(target, str(p, "--layer"), hits, opt2("--label"));
  return 0;
}
async function markBeats(comp, layer, hits, label) {
  const code = `var __L = AE.layer(AE.comp(${jsstr(comp)}), ${jsstr(layer)});
var __f = [${hits.map((h) => h.frame).join(",")}], __s = [${hits.map((h) => h.strength.toFixed(2)).join(",")}];
for (var __i = 0; __i < __f.length; __i++) { AE.marker(__L, __f[__i], "beat " + __s[__i]${label === void 0 ? "" : `, {label: ${label}}`}); }
log(__f.length + " beat marker(s) on '" + __L.name + "'");
`;
  const r = await runSnippet("beats", "mark", code, { undo: true, label: "ae beats", rollback: true, quiet: true });
  if (!r.code) err(readLog(r.log).split("\n").find((l) => l.includes("beat marker")) ?? "");
  return r.code;
}

// src/commands/export.ts
import { spawn as spawn3 } from "node:child_process";
import { once } from "node:events";
import { mkdirSync as mkdirSync3, readdirSync as readdirSync2, readFileSync as readFileSync3, rmSync as rmSync2, statSync as statSync3 } from "node:fs";
import path6 from "node:path";

// src/media.ts
import { spawnSync as spawnSync3 } from "node:child_process";
import { mkdirSync as mkdirSync2 } from "node:fs";
import path5 from "node:path";
var safeLabel = (s2) => s2.replace(/[^A-Za-z0-9 ._#=+-]/g, "_");
function makeSheet(outFile, cols, cellWidth, cells) {
  need("ffmpeg");
  need("ffprobe");
  if (!cells.length) die("sheet: no images");
  const probe = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", cells[0].file]);
  const m = /^(\d+),(\d+)/.exec(probe.stdout.trim());
  if (probe.status !== 0 || !m) die(`sheet: cannot read ${cells[0].file}`);
  const w = +m[1];
  const h = +m[2];
  const ch = Math.floor((Math.floor(cellWidth * h / w) + 1) / 2) * 2;
  const fs = Math.max(14, Math.floor(ch / 12));
  const font2 = labelFont();
  const inputs = [];
  const filters = [];
  const layout = [];
  let stack = "";
  const sq = Math.max(8, Math.round(cellWidth / 48));
  const g = (v) => `'if(mod(floor(X/${sq})+floor(Y/${sq}),2),${v},${v - 48})'`;
  const bgs = cells.map((_, i2) => `[bg${i2}]`).join("");
  filters.push(`color=c=gray:s=${cellWidth}x${ch}:d=1,format=rgb24,geq=r=${g(150)}:g=${g(150)}:b=${g(150)}${cells.length > 1 ? `,split=${cells.length}` : ""}${bgs}`);
  cells.forEach((c, i2) => {
    inputs.push("-i", c.file);
    const dt = font2 ? `,drawtext=fontfile='${font2}':text='${safeLabel(c.label)}':x=8:y=8:fontsize=${fs}:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=5` : "";
    filters.push(`[${i2}:v]scale=${cellWidth}:${ch}:force_original_aspect_ratio=decrease,format=rgba[s${i2}]`);
    filters.push(`[bg${i2}][s${i2}]overlay=(W-w)/2:(H-h)/2:format=auto,format=rgb24${dt}[v${i2}]`);
    layout.push(`${i2 % cols * cellWidth}_${Math.floor(i2 / cols) * ch}`);
    stack += `[v${i2}]`;
  });
  let fc;
  if (cells.length === 1) fc = filters.join(";").replace(/\[v0\]$/, "[out]");
  else fc = filters.join(";") + `;${stack}xstack=inputs=${cells.length}:layout=${layout.join("|")}:fill=black[out]`;
  mkdirSync2(path5.dirname(outFile), { recursive: true });
  const r = run("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", fc, "-map", "[out]", "-frames:v", "1", "-update", "1", outFile], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) die(`ffmpeg failed building ${outFile}`);
}
function probeVideo(file) {
  const r = run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate,avg_frame_rate,nb_frames,codec_name,pix_fmt:stream_tags=alpha_mode:stream_side_data=rotation:format=duration", "-of", "json", file]);
  let j = {};
  try {
    j = JSON.parse(r.stdout);
  } catch {
  }
  const streams = j.streams ?? [];
  const v = streams.find((s3) => s3.codec_type === "video") ?? {};
  const a = streams.find((s3) => s3.codec_type === "audio");
  const rot = (v.side_data_list ?? []).find((d) => d.rotation !== void 0)?.rotation;
  const s2 = (k) => v[k] === void 0 ? "" : String(v[k]);
  return {
    width: s2("width"),
    height: s2("height"),
    rFrameRate: s2("r_frame_rate"),
    avgFrameRate: s2("avg_frame_rate"),
    nbFrames: s2("nb_frames"),
    codec: s2("codec_name"),
    pixFmt: s2("pix_fmt"),
    duration: j.format?.duration ?? "",
    alphaMode: String(v.tags?.alpha_mode ?? ""),
    rotation: rot === void 0 ? "" : String(rot),
    audio: !!a,
    audioCodec: a?.codec_name === void 0 ? "" : String(a.codec_name)
  };
}
function rate(r) {
  const [a, b] = r.split("/").map(Number);
  return b > 0 ? a / b : NaN;
}
function readRgba(file) {
  need("ffmpeg");
  need("ffprobe");
  const probe = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]);
  const m = /^(\d+),(\d+)/.exec(probe.stdout.trim());
  if (probe.status !== 0 || !m) die(`cannot read image ${file}`);
  const w = +m[1];
  const h = +m[2];
  const r = spawnSync3("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: w * h * 4 + 1024 });
  if (r.status !== 0 || r.stdout.length < w * h * 4) die(`ffmpeg could not decode ${file}`);
  return { w, h, px: r.stdout };
}
function measureInk(img, o = {}) {
  const { w, h, px } = img;
  const [bx, by, bw, bh] = o.box ?? [0, 0, w, h];
  const X0 = Math.max(0, bx), Y0 = Math.max(0, by), X1 = Math.min(w, bx + bw), Y1 = Math.min(h, by + bh);
  let alpha = false;
  for (let i2 = 3; i2 < px.length; i2 += 4) if (px[i2] < 250) {
    alpha = true;
    break;
  }
  let bg = o.bg;
  if (!alpha && !bg) {
    const at2 = (x, y) => {
      const i2 = (y * w + x) * 4;
      return [px[i2], px[i2 + 1], px[i2 + 2]];
    };
    const cs = [at2(X0, Y0), at2(X1 - 1, Y0), at2(X0, Y1 - 1), at2(X1 - 1, Y1 - 1)];
    const key = (c) => c.join(",");
    const n = /* @__PURE__ */ new Map();
    for (const c of cs) n.set(key(c), (n.get(key(c)) ?? 0) + 1);
    bg = cs.reduce((a, c) => (n.get(key(c)) ?? 0) > (n.get(key(a)) ?? 0) ? c : a);
  }
  const t = o.threshold ?? 24;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, count = 0, r = 0, g = 0, b = 0;
  for (let y = Y0; y < Y1; y++) {
    for (let x = X0; x < X1; x++) {
      const i2 = (y * w + x) * 4;
      const ink = alpha && !o.bg ? px[i2 + 3] > 8 : Math.max(Math.abs(px[i2] - bg[0]), Math.abs(px[i2 + 1] - bg[1]), Math.abs(px[i2 + 2] - bg[2])) > t;
      if (!ink) continue;
      count++;
      r += px[i2];
      g += px[i2 + 1];
      b += px[i2 + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!count) return null;
  const hex2 = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0").toUpperCase()).join("");
  return { x0, y0, x1, y1, count, mean: [r / count, g / count, b / count], bg: alpha && !o.bg ? "transparent" : hex2(bg) };
}
function cropFilter(region, scale, imgW, imgH) {
  const [x, y, w, h] = region.map((v) => v * scale);
  const X = Math.max(0, Math.min(imgW - 1, Math.round(x)));
  const Y = Math.max(0, Math.min(imgH - 1, Math.round(y)));
  const W = Math.max(1, Math.min(imgW - X, Math.round(w)));
  const H = Math.max(1, Math.min(imgH - Y, Math.round(h)));
  return `crop=${W}:${H}:${X}:${Y}`;
}

// src/presets.ts
var H264 = ["-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p"];
var AAC = ["-c:a", "aac", "-b:a", "320k", "-ar", "48000"];
var FASTSTART = ["-movflags", "+faststart"];
var PRESETS = [
  { name: "youtube-1080", use: "YouTube / Vimeo, Full HD", ext: "mp4", width: 1920, height: 1080, video: H264, audio: AAC, container: FASTSTART },
  { name: "youtube-4k", use: "YouTube / Vimeo, 4K UHD", ext: "mp4", width: 3840, height: 2160, video: H264, audio: AAC, container: FASTSTART },
  { name: "shorts", aliases: ["reels", "tiktok"], use: "YouTube Shorts, Instagram Reels, TikTok (vertical 9:16)", ext: "mp4", width: 1080, height: 1920, video: H264, audio: AAC, container: FASTSTART },
  { name: "square", use: "Instagram / social feed, 1:1", ext: "mp4", width: 1080, height: 1080, video: H264, audio: AAC, container: FASTSTART },
  {
    name: "web",
    use: "small H.264 for sites, docs, chats (at most 1280 wide)",
    ext: "mp4",
    maxWidth: 1280,
    video: ["-c:v", "libx264", "-preset", "slow", "-crf", "23", "-profile:v", "high", "-pix_fmt", "yuv420p"],
    audio: ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"],
    container: FASTSTART
  },
  {
    name: "prores",
    use: "master for editing / delivery: ProRes 422 HQ at comp size",
    ext: "mov",
    video: ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le", "-vendor", "apl0"],
    audio: ["-c:a", "pcm_s16le"]
  },
  {
    name: "prores-alpha",
    use: "master with transparency: ProRes 4444 + alpha at comp size",
    ext: "mov",
    alpha: true,
    video: ["-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", "-alpha_bits", "16", "-vendor", "apl0"],
    audio: ["-c:a", "pcm_s16le"]
  },
  {
    name: "webm-alpha",
    use: "transparent video for web / UI: VP9 + alpha",
    ext: "webm",
    alpha: true,
    video: ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "30", "-b:v", "0", "-row-mt", "1"],
    audio: ["-c:a", "libopus", "-b:a", "128k"]
  },
  { name: "gif", use: "animated GIF, 20 fps (GIF frame times are in 1/100 s), at most 640 wide", ext: "gif", maxWidth: 640, fps: 20, gif: true, video: [], audio: null }
];
function findPreset(name) {
  const n = name.toLowerCase();
  return PRESETS.find((p) => p.name === n || p.aliases?.includes(n));
}
function presetNames() {
  return PRESETS.flatMap((p) => [p.name, ...p.aliases ?? []]);
}
function listPresets() {
  const w = Math.max(...PRESETS.map((p) => p.name.length));
  return PRESETS.map((p) => {
    const size = p.width ? `${p.width}x${p.height}` : p.maxWidth ? `<=${p.maxWidth}w` : "comp size";
    const also = p.aliases ? `  (also: ${p.aliases.join(", ")})` : "";
    return `${p.name.padEnd(w)}  ${size.padEnd(9)}  .${p.ext.padEnd(4)}  ${p.use}${also}`;
  }).join("\n");
}
function aspectMismatch(p, inW, inH) {
  if (!p.width || !p.height) return false;
  return Math.abs(inW / inH - p.width / p.height) > 5e-3;
}
function videoFilter(p, inW, inH, fit) {
  const f = [];
  if (p.fps) f.push(`fps=${p.fps}`);
  if (p.width && p.height) {
    const W = p.width;
    const H = p.height;
    if (!aspectMismatch(p, inW, inH)) f.push(`scale=${W}:${H}:flags=lanczos`);
    else if (fit === "crop") f.push(`scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${W}:${H}`);
    else f.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`);
  } else if (p.maxWidth && inW > p.maxWidth) {
    f.push(`scale=${p.maxWidth}:-2:flags=lanczos`);
  } else {
    f.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  }
  f.push("setsar=1");
  if (p.gif) return f.join(",") + ",split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5";
  return f.join(",");
}
function ffmpegArgs(p, input, output, o) {
  const audio = o.hasAudio && p.audio ? p.audio : ["-an"];
  return [
    "-v",
    "error",
    ...o.stats ? ["-stats"] : [],
    "-y",
    "-i",
    input,
    "-vf",
    videoFilter(p, o.inW, o.inH, o.fit),
    ...p.video,
    ...audio,
    ...p.container ?? [],
    output
  ];
}

// src/commands/export.ts
var USAGE2 = 'usage: ae export "Comp" [--preset youtube-1080] [--out file] [--full | --from F --to F] [--fit pad|crop] [--force] [--keep-intermediate] [--timeout s] [--quick [--res full|half|third|quarter]] [--ame [--wait]]   (presets: ae export --list)';
var RENDER_TIMEOUT = 3600;
async function cmdExport(argv) {
  const p = parseArgs(argv, "export", ["--preset", "--out", "--from", "--to", "--fit", "--timeout", "--res"], ["--full", "--force", "--keep-intermediate", "--ame", "--wait", "--list", "--quick"]);
  if (p.opts["--list"]) {
    out(listPresets());
    return 0;
  }
  if (p.pos.length !== 1) die(USAGE2);
  const comp = p.pos[0];
  const presetName = str(p, "--preset", "youtube-1080");
  const preset = findPreset(presetName) ?? die(`unknown preset '${presetName}'; one of: ${presetNames().join(", ")}`);
  const fit = str(p, "--fit", "pad");
  if (fit !== "pad" && fit !== "crop") die("--fit must be pad or crop");
  const from = frameOpt(p.opts["--from"], "--from");
  const to = frameOpt(p.opts["--to"], "--to");
  if (p.opts["--full"] && (from !== void 0 || to !== void 0)) die("--full and --from/--to exclude each other");
  if (p.opts["--wait"] && !p.opts["--ame"]) die("--wait only goes with --ame");
  if (p.opts["--quick"] && p.opts["--ame"]) die("--quick and --ame exclude each other");
  if (p.opts["--res"] && !p.opts["--quick"]) die("--res only goes with --quick (a render-queue export is always full size)");
  const res = str(p, "--res", "full");
  if (!["full", "half", "third", "quarter"].includes(res)) die("--res must be full|half|third|quarter");
  const timeout = p.opts["--timeout"] ? Number(p.opts["--timeout"]) : RENDER_TIMEOUT;
  if (!(timeout > 0)) die("--timeout must be a number of seconds");
  const safe = comp.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  const ext = p.opts["--ame"] ? "mp4" : preset.ext;
  const target = abspath(str(p, "--out") || `${safe}_${preset.name}.${ext}`);
  if (exists(target) && !p.opts["--force"]) die(`${target} exists; add --force to overwrite it`);
  const span = { full: !!p.opts["--full"], from, to };
  if (p.opts["--ame"]) return exportWithAme(comp, preset, target, span, timeout, !!p.opts["--wait"]);
  need("ffmpeg");
  need("ffprobe");
  const master = path6.join(WORK, "export", `${safe}_${preset.name}_master.mov`);
  let rendered;
  if (p.opts["--quick"]) {
    err(`ae: snapping '${comp}' frame by frame (quick: no render queue, no audio)...`);
    rendered = await snapMaster(comp, master, span, res, p.opts["--timeout"] ? timeout : void 0);
  } else {
    err(`ae: rendering '${comp}' in After Effects (AE is busy until the render finishes)...`);
    rendered = await renderInAe(comp, master, { kind: preset.alpha ? "alpha" : "master", ...span }, timeout);
  }
  if (typeof rendered === "number") return rendered;
  err(`ae: encoding ${preset.name}...`);
  const code = encode(preset, rendered, target, fit, true);
  if (p.opts["--keep-intermediate"]) err(`ae: master kept: ${rendered}`);
  else rmSync2(rendered, { force: true });
  if (code) return code;
  out("EXPORT " + target);
  out(describe(target));
  return 0;
}
function frameOpt(v, name) {
  if (typeof v !== "string") return void 0;
  if (!/^\d+$/.test(v)) die(`${name} must be a comp frame number, got '${v}'`);
  return parseInt(v, 10);
}
function renderOptsJs(o) {
  const parts = [`kind: ${jsstr(o.kind)}`];
  if (o.full) parts.push("full: true");
  if (o.from !== void 0) parts.push(`from: ${o.from}`);
  if (o.to !== void 0) parts.push(`to: ${o.to}`);
  if (o.ame) parts.push("ame: true");
  return "{" + parts.join(", ") + "}";
}
async function renderInAe(comp, file, o, timeout) {
  const code = `AE.render(AE.comp(${jsstr(comp)}), ${jsstr(file)}, ${renderOptsJs(o)});
`;
  const r = await runSnippet("export", "render", code, { undo: true, label: "ae export", quiet: true, timeout });
  if (r.code) return r.code;
  const log = readLog(r.log).split("\n");
  const template = log.find((l) => l.startsWith("TEMPLATE "));
  if (template) err(`ae: AE output module: ${template.slice(9)}`);
  const done = log.find((l) => l.startsWith(o.ame ? "AME " : "RENDERED "));
  const written = done ? done.slice(done.indexOf(" ") + 1) : "";
  if (!written || !o.ame && !isFile(written)) {
    err(`ae: AE did not report a rendered file (log: ${r.log})`);
    return 1;
  }
  return written;
}
var QUICK_CHUNK = 250;
function fpsArg(fps) {
  const ntsc = Math.round(fps * 1.001);
  if (Math.abs(fps - ntsc / 1.001) < 1e-4 && Math.abs(fps - ntsc) > 1e-3) return `${ntsc * 1e3}/1001`;
  if (Math.abs(fps - Math.round(fps)) < 1e-6) return String(Math.round(fps));
  return String(fps);
}
async function snapMaster(comp, file, span, res, timeout) {
  const dir = path6.join(WORK, "export", "quick");
  mkdirSync3(dir, { recursive: true });
  const clean = () => {
    for (const f of readdirSync2(dir)) if (/^q_f\d+\.png$/.test(f)) rmSync2(path6.join(dir, f), { force: true });
  };
  clean();
  const rangeOpts = [span.full ? "full: true" : "", span.from !== void 0 ? `from: ${span.from}` : "", span.to !== void 0 ? `to: ${span.to}` : ""].filter(Boolean).join(", ");
  const head = `var c = AE.comp(${jsstr(comp)}), r = AE.frameRange(c, {${rangeOpts}});
log("RANGE " + r[0] + " " + r[1] + " " + c.frameRate);
`;
  const deadline = timeout === void 0 ? void 0 : Date.now() + timeout * 1e3;
  const r0 = await runSnippet("export", "quick", head, { undo: false, label: "ae export", quiet: true, deadline });
  if (r0.code) return r0.code;
  const [a, b, fps] = (readLog(r0.log).split("\n").find((l) => l.startsWith("RANGE ")) ?? "").slice(6).split(" ").map(Number);
  if (!(fps > 0) || !(b >= a)) {
    err(`ae: could not read the frame range (log: ${r0.log})`);
    return 1;
  }
  const ff = spawn3("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "png", "-framerate", fpsArg(fps), "-i", "-", "-c:v", "png", "-pix_fmt", "rgba", file], { stdio: ["pipe", "ignore", "inherit"] });
  let exited = false;
  const finished = new Promise((resolve) => {
    ff.on("error", () => resolve(-1));
    ff.on("close", (code) => resolve(code ?? -1));
  }).then((code) => {
    exited = true;
    return code;
  });
  ff.stdin.on("error", () => {
  });
  const stop = async () => {
    ff.kill("SIGKILL");
    ff.stdin.destroy();
    await finished;
    try {
      rmSync2(file, { force: true });
      clean();
    } catch {
    }
  };
  let n = 0;
  try {
    for (let from = a; from <= b; from += QUICK_CHUNK) {
      const to = Math.min(b, from + QUICK_CHUNK - 1);
      if (exited) break;
      if (deadline !== void 0 && Date.now() >= deadline) {
        err(`ae: timeout: ${n} of ${b - a + 1} frames after ${timeout}s`);
        await stop();
        return 3;
      }
      const code = `var fr = [];
for (var f = ${from}; f <= ${to}; f++) { fr.push(f); }
AE.snap(${jsstr(comp)}, fr, ${jsstr(dir)}, "q", ${jsstr(res)});
`;
      const r = await runSnippet("export", "quick", code, { undo: false, label: "ae export", quiet: true, ...timeout === void 0 ? { snapTimeout: Math.max(SNAP_TIMEOUT, 600) } : { deadline, snapTimeout: Infinity } });
      if (r.code) {
        await stop();
        return r.code;
      }
      const pngs = readLog(r.log).split("\n").filter((l) => l.startsWith("PNG ")).map((l) => l.slice(4));
      if (pngs.length !== to - from + 1) {
        err(`ae: frames ${from}..${to}: ${pngs.length} came back (log: ${r.log})`);
        await stop();
        return 1;
      }
      for (const png of pngs) {
        if (exited) break;
        if (!ff.stdin.write(readFileSync3(png))) await Promise.race([once(ff.stdin, "drain").catch(() => {
        }), finished]);
        rmSync2(png, { force: true });
      }
      if (exited) break;
      n += pngs.length;
      if (b - a + 1 > QUICK_CHUNK) err(`ae: ${n} of ${b - a + 1} frames`);
    }
  } catch (e) {
    await stop();
    throw e;
  }
  if (exited && n < b - a + 1) {
    err(`ae: ffmpeg stopped after ${n} of ${b - a + 1} frames`);
    await stop();
    return 1;
  }
  ff.stdin.end();
  if (await finished !== 0 || !isFile(file)) {
    err(`ae: ffmpeg could not join the ${n} frames`);
    await stop();
    return 1;
  }
  err(`ae: ${n} frames at ${+fps.toFixed(3)} fps`);
  return file;
}
function encode(preset, input, output, fit, stats = false) {
  const v = probeVideo(input);
  const inW = Number(v.width);
  const inH = Number(v.height);
  if (!(inW > 0 && inH > 0)) {
    err(`ae: cannot read the rendered master ${input}`);
    return 1;
  }
  if (aspectMismatch(preset, inW, inH)) {
    err(`ae: ${inW}x${inH} does not match ${preset.name} (${preset.width}x${preset.height}): ` + (fit === "crop" ? "cropped to fill the frame" : "letterboxed; add --fit crop to fill the frame instead"));
  }
  const r = run("ffmpeg", ffmpegArgs(preset, input, output, { inW, inH, fit, hasAudio: v.audio, stats }), { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) {
    err(`ae: ffmpeg failed encoding ${output}`);
    return 1;
  }
  return 0;
}
function describe(file) {
  const v = probeVideo(file);
  const fps = rate(v.avgFrameRate);
  const vp9Alpha = v.alphaMode === "1";
  const alpha = /^(yuva|rgba|argb|bgra|abgr|gbrap|ya)/.test(v.pixFmt) || v.pixFmt === "pal8" || vp9Alpha;
  const dur = Number(v.duration);
  return `${v.width}x${v.height} ${isNaN(fps) ? "?" : +fps.toFixed(3)}fps ${isNaN(dur) ? "?" : dur.toFixed(2)}s ${v.codec} ${v.pixFmt}${alpha ? " (alpha)" : ""} audio=${v.audio ? "yes" : "no"} size=${(statSync3(file).size / 1048576).toFixed(1)}MB`;
}
function ameInstalled() {
  try {
    return readdirSync2("/Applications").some((d) => d.startsWith("Adobe Media Encoder"));
  } catch {
    return false;
  }
}
async function exportWithAme(comp, preset, target, span, timeout, wait) {
  if (!ameInstalled()) die("Adobe Media Encoder not found in /Applications; export without --ame");
  if (preset.name !== "youtube-1080") {
    err(`ae: --ame encodes with AE's H.264 template at the comp size; the '${preset.name}' preset's size and codec are not applied`);
  }
  const written = await renderInAe(comp, target, { kind: "h264", ame: true, ...span }, 120);
  if (typeof written === "number") return written;
  out("AME " + written);
  if (!wait) {
    err("ae: Media Encoder is encoding in the background; add --wait to wait for the file");
    return 0;
  }
  err("ae: waiting for Media Encoder...");
  const start = Date.now();
  let lastSize = -1;
  let stableSince = 0;
  while (Date.now() - start < timeout * 1e3) {
    await sleep(1e3);
    if (!isFile(written)) continue;
    const size = statSync3(written).size;
    if (size > 0 && size === lastSize) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince >= 5e3 && Number(probeVideo(written).duration) > 0) {
        out("EXPORT " + written);
        out(describe(written));
        return 0;
      }
    } else {
      stableSince = 0;
    }
    lastSize = size;
  }
  err(`ae: timeout: Media Encoder did not finish ${written} within ${timeout}s`);
  return 3;
}

// src/commands/inspect.ts
import { mkdirSync as mkdirSync5, readFileSync as readFileSync4, renameSync as renameSync2 } from "node:fs";
import path8 from "node:path";

// src/commands/media.ts
import { mkdirSync as mkdirSync4, readdirSync as readdirSync3, rmSync as rmSync3 } from "node:fs";
import path7 from "node:path";
async function cmdSheet(argv) {
  const p = parseArgs(argv, "sheet", ["--cols", "--width"]);
  const [outFile, ...images] = p.pos;
  if (!outFile || !images.length) die("usage: ae sheet out.png a.png b.png ... [--cols N] [--width px]");
  const target = abspath(outFile);
  makeSheet(target, int(p, "--cols", 4), int(p, "--width", 640), images.map((f) => ({ label: basenameNoExt(f), file: f })));
  out(target);
  return 0;
}
async function cmdProbe(argv) {
  need("ffprobe");
  const p = parseArgs(argv, "probe", ["--fps"]);
  const vid = p.pos[p.pos.length - 1];
  if (!vid || !isFile(vid)) die("usage: ae probe video.mp4 [--fps N]");
  const v = probeVideo(vid);
  const rot = v.rotation;
  const aud = v.audioCodec;
  const fmt2 = (n) => isNaN(n) ? "?" : n.toFixed(3);
  out(`file=${vid}`);
  out(`width=${v.width} height=${v.height}${rot ? " rotation=" + rot : ""}`);
  out(`fps=${fmt2(rate(v.avgFrameRate))} (avg_frame_rate=${v.avgFrameRate} r_frame_rate=${v.rFrameRate} = ${fmt2(rate(v.rFrameRate))})${v.avgFrameRate !== v.rFrameRate ? "  VFR?" : ""}`);
  out(`duration=${v.duration}s frames=${v.nbFrames || "?"} codec=${v.codec} audio=${aud || "none"}`);
  const fps = str(p, "--fps");
  const dur = Number(v.duration);
  if (fps && dur > 0) out(`at ${fps}fps: ${(dur * Number(fps)).toFixed(1)} comp frames`);
  return 0;
}
async function cmdFrames(argv) {
  need("ffmpeg");
  need("ffprobe");
  const p = parseArgs(argv, "frames", ["--n", "--cols", "--width", "--from", "--to", "--out"]);
  const vid = p.pos[p.pos.length - 1];
  if (!vid || !isFile(vid)) die("usage: ae frames video.mp4 [--n 12] [--cols 4] [--width 480] [--from s] [--to s] [--out sheet.png]");
  const n = int(p, "--n", 12);
  const width = int(p, "--width", 480);
  const v = probeVideo(vid);
  const from = Number(str(p, "--from", "0"));
  const to = Number(str(p, "--to", v.duration));
  const fps = rate(v.avgFrameRate);
  const base2 = basenameNoExt(vid).replace(/[^A-Za-z0-9_-]/g, "_");
  const dir = path7.join(WORK, "frames", base2);
  mkdirSync4(dir, { recursive: true });
  for (const f of readdirSync3(dir)) if (/^cell_.*\.png$/.test(f)) rmSync3(path7.join(dir, f), { force: true });
  const sheet = abspath(str(p, "--out") || path7.join(WORK, "frames", base2 + "_sheet.png"));
  const cells = Array.from({ length: n }, (_, i2) => {
    const t = (from + (to - from) * (i2 + 0.5) / n).toFixed(3);
    const sf = isNaN(fps) ? "?" : String(Math.floor(Number(t) * fps + 0.5));
    return { i: i2, t, sf, label: `${i2}  ${t}s  f${sf}`, file: path7.join(dir, `cell_${String(i2).padStart(3, "0")}.png`) };
  });
  const codes = await pool(cells, (c) => runAsync("ffmpeg", ["-v", "error", "-y", "-ss", c.t, "-i", vid, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-update", "1", c.file]));
  const bad = codes.findIndex((c) => c !== 0);
  if (bad >= 0) die(`ffmpeg failed at t=${cells[bad].t}`);
  for (const c of cells) out(`${String(c.i).padStart(2)}  t=${c.t}s  srcframe=${c.sf}`);
  makeSheet(sheet, int(p, "--cols", 4), width, cells);
  out("SHEET " + sheet);
  return 0;
}
function parseBox(spec, name) {
  const v = spec.split(",").map(Number);
  if (v.length !== 4 || v.some((n) => isNaN(n)) || v[2] <= 0 || v[3] <= 0) die(`${name} must be x,y,w,h (w and h > 0), got '${spec}'`);
  return v;
}
var f1 = (n) => (Math.round(n * 10) / 10).toString();
var hexOf = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0").toUpperCase()).join("");
var inkLine = (label, k) => `${label}: ink ${k.x0},${k.y0}..${k.x1},${k.y1}  ${k.x1 - k.x0 + 1}x${k.y1 - k.y0 + 1}  centre ${f1((k.x0 + k.x1 + 1) / 2)},${f1((k.y0 + k.y1 + 1) / 2)}  mean ${hexOf(k.mean)}  (bg ${k.bg})`;
async function cmdMeasure(argv) {
  const p = parseArgs(argv, "measure", ["--box", "--bg", "--threshold"]);
  const [a, b] = p.pos;
  if (!a || p.pos.length > 2) die("usage: ae measure a.png [b.png] [--box x,y,w,h] [--bg #RRGGBB] [--threshold 24]");
  const bgs = str(p, "--bg");
  let bg;
  if (bgs) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(bgs);
    if (!m) die("--bg must be #RRGGBB");
    bg = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  }
  const box = str(p, "--box") ? parseBox(str(p, "--box"), "--box") : void 0;
  const threshold = int(p, "--threshold", 24);
  for (const f of p.pos) if (!isFile(f)) die("no such file: " + f);
  const ia = readRgba(a);
  const ka = measureInk(ia, { bg, threshold, box });
  out(ka ? inkLine(a, ka) : `${a}: no ink`);
  if (!b) return 0;
  const ib = readRgba(b);
  const s2 = ia.w / ib.w;
  const kb = measureInk(ib, { bg, threshold, box: box?.map((v) => v / s2) });
  out(kb ? inkLine(b, kb) : `${b}: no ink`);
  if (!ka || !kb) return 0;
  const c = (k, f) => [(k.x0 + k.x1 + 1) / 2 * f, (k.y0 + k.y1 + 1) / 2 * f, (k.x1 - k.x0 + 1) * f, (k.y1 - k.y0 + 1) * f];
  const [ax, ay, aw, ah] = c(ka, 1);
  const [bx, by, bw, bh] = c(kb, s2);
  const sg = (n) => (n >= 0 ? "+" : "") + f1(n);
  out(`delta b-a${s2 !== 1 ? ` (b scaled x${f1(s2)} to a's pixels)` : ""}: centre ${sg(bx - ax)},${sg(by - ay)}  size ${sg(bw - aw)}x${sg(bh - ah)}`);
  return 0;
}

// src/commands/inspect.ts
async function cmdDump(argv) {
  const p = parseArgs(argv, "dump", ["--depth", "--layer", "--max-keys", "--at"], ["--no-keys", "--raw-text", "--props"]);
  if (!p.pos.length) die('usage: ae dump "Comp Name" [--depth N] [--layer name] [--at F] [--props] [--no-keys] [--max-keys N] [--raw-text]');
  const comp = p.pos[p.pos.length - 1];
  const layer = str(p, "--layer");
  const raw = !!p.opts["--raw-text"];
  const code = `log(AE.dump(AE.comp(${jsstr(comp)}), {depth: ${int(p, "--depth", 0)}, keys: ${!p.opts["--no-keys"]}, maxKeys: ${int(p, "--max-keys", 30)}, filter: ${layer ? jsstr(layer) : "null"}, rawText: ${raw}, at: ${p.opts["--at"] === void 0 ? "null" : int(p, "--at", 0)}, props: ${!!p.opts["--props"]}}));
`;
  return (await runSnippet("dump", "dump", code, { undo: raw, label: "ae dump" })).code;
}
async function cmdTree(argv) {
  const main2 = argv[0] === "--main" && argv[1] !== void 0 ? jsstr(argv[1]) : "null";
  return (await runSnippet("tree", "tree", `log(AE.tree(${main2}));
`, { undo: false, label: "ae tree" })).code;
}
function parseFrames(spec) {
  const res = [];
  const bad = () => die(`bad frame list '${spec}' (use 8,44,90 or 10-100:10)`);
  for (const part of spec.split(",")) {
    const range = /^(\d+)-(\d+)(?::(\d+))?$/.exec(part);
    if (range) {
      const step = range[3] === void 0 ? 1 : +range[3];
      if (step <= 0) die(`bad step in '${part}'`);
      for (let f = +range[1]; f <= +range[2]; f += step) res.push(f);
    } else if (/^\d+(\.\d+)?$/.test(part)) {
      res.push(+part);
    } else {
      bad();
    }
  }
  if (!res.length) bad();
  return res;
}
var RES = ["full", "half", "third", "quarter"];
async function snapFrames(comp, frames, dir, prefix, res, crop, snapTimeout) {
  mkdirSync5(dir, { recursive: true });
  const code = `var c = AE.comp(${jsstr(comp)});
log("SIZE " + c.width);
AE.snap(c, [${frames.join(",")}], ${jsstr(dir)}, ${jsstr(prefix)}, ${jsstr(res)});
`;
  const r = await runSnippet("snap", "snap", code, { undo: false, label: "ae snap", quiet: true, snapTimeout });
  const cells = [];
  if (r.code) return { code: r.code, cells };
  const log = readLog(r.log).split("\n");
  const compW = Number(log.find((l) => l.startsWith("SIZE "))?.slice(5));
  for (const line of log) {
    if (!line.startsWith("PNG ")) continue;
    const file = line.slice(4);
    if (crop) cropPng(file, crop, compW);
    const m = /_f(\d+)\.png$/.exec(file);
    cells.push({ label: "f" + (m ? parseInt(m[1], 10) : "?"), file });
  }
  return { code: 0, cells };
}
async function cmdSnap(argv) {
  const p = parseArgs(argv, "snap", ["--out", "--prefix", "--res", "--cols", "--width", "--timeout", "--crop"], ["--sheet"]);
  const [comp, spec] = p.pos;
  if (!comp || !spec) die('usage: ae snap "Comp" 8,44,90 [--out dir] [--prefix p] [--res full|half|third|quarter] [--crop x,y,w,h] [--sheet] [--cols N] [--width px]');
  const crop = str(p, "--crop") ? parseBox(str(p, "--crop"), "--crop") : null;
  const res = str(p, "--res", "half");
  if (!RES.includes(res)) die("--res must be full|half|third|quarter");
  const frames = parseFrames(spec);
  const prefix = str(p, "--prefix") || comp.replace(/[^A-Za-z0-9_-]/g, "_");
  const dir = abspath(str(p, "--out") || path8.join(WORK, "snap", comp.replace(/[^A-Za-z0-9_-]/g, "_")));
  const r = await snapFrames(comp, frames, dir, prefix, res, crop, p.opts["--timeout"] !== void 0 ? seconds(p.opts["--timeout"]) : void 0);
  if (r.code) return r.code;
  for (const c of r.cells) out(c.file);
  if (p.opts["--sheet"] && r.cells.length) {
    const sheet = path8.join(dir, prefix + "_sheet.png");
    makeSheet(sheet, int(p, "--cols", 4), int(p, "--width", 640), r.cells);
    out("SHEET " + sheet);
  }
  return 0;
}
function cropPng(file, region, compW) {
  const b = readFileSync4(file);
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  const tmp = file.replace(/\.png$/, ".crop.png");
  const r = run("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", cropFilter(region, compW > 0 ? w / compW : 1, w, h), "-frames:v", "1", "-update", "1", tmp], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) die(`ffmpeg could not crop ${file}`);
  renameSync2(tmp, file);
}

// src/commands/save.ts
import { copyFileSync, mkdirSync as mkdirSync6, statSync as statSync4, utimesSync } from "node:fs";
import path9 from "node:path";
var logValue = (log, key) => (readLog(log).split("\n").find((l) => l.startsWith(key + " ")) ?? "").slice(key.length + 1);
async function cmdSave(argv) {
  const usage = () => die("usage: ae save [--backup] [--status] [--as file.aep]");
  const p = parseArgs(argv, "save", ["--as"], ["--backup", "--status"], usage);
  if (p.pos.length) usage();
  const as = str(p, "--as") ? abspath(str(p, "--as")) : "";
  const st = await runSnippet("save", "status", 'var __p=app.project.file;log("PATH "+(__p?__p.fsName:""));log("DIRTY "+app.project.dirty);\n', {
    undo: false,
    label: "ae save status",
    quiet: true
  });
  if (st.code) return st.code;
  const project = logValue(st.log, "PATH");
  const dirty = logValue(st.log, "DIRTY");
  out(`project: ${project || "<untitled>"}`);
  out(`unsaved changes: ${dirty}`);
  if (p.opts["--status"]) return 0;
  if (!as) {
    if (!project) die("project has never been saved; use: ae save --as /path/file.aep");
    if (dirty !== "true") {
      out("nothing to save");
      return 0;
    }
  } else {
    if (!/\.aepx?$/.test(as)) die("--as path must end in .aep or .aepx");
    if (!isDir(path9.dirname(as))) die("folder does not exist: " + path9.dirname(as));
  }
  if (p.opts["--backup"] && project && isFile(project)) {
    const name = path9.basename(project);
    const ext = path9.extname(name);
    const dest = path9.join(path9.dirname(project), "Backups", `${name.slice(0, name.length - ext.length)}-${stamp(/* @__PURE__ */ new Date())}${ext}`);
    try {
      mkdirSync6(path9.dirname(dest), { recursive: true });
      copyFileSync(project, dest);
      const s3 = statSync4(project);
      utimesSync(dest, s3.atime, s3.mtime);
    } catch {
      die(`backup failed (${dest}); not saved`);
    }
    out("backup: " + dest);
  }
  const save = as ? `app.project.save(new File(${jsstr(as)}));` : "app.project.save();";
  const sv = await runSnippet("save", "save", save + 'log("SAVED "+app.project.file.fsName);log("DIRTY "+app.project.dirty);\n', { undo: false, label: "ae save", quiet: true });
  if (sv.code) return sv.code;
  const saved = logValue(sv.log, "SAVED");
  if (!saved || !isFile(saved)) {
    err(`ae: save did not confirm (log: ${sv.log})`);
    return 1;
  }
  const s2 = statSync4(saved);
  out(`saved: ${saved} (${humanSize(s2.size)}, ${s2.mtime.toTimeString().slice(0, 8)})`);
  if (logValue(sv.log, "DIRTY") !== "false") err("ae: warning: AE still reports unsaved changes");
  return 0;
}
function stamp(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function humanSize(n) {
  const units = ["B", "K", "M", "G"];
  let i2 = 0;
  while (n >= 1024 && i2 < units.length - 1) {
    n /= 1024;
    i2++;
  }
  return (i2 === 0 ? String(n) : n < 10 ? n.toFixed(1) : String(Math.round(n))) + units[i2];
}

// src/commands/script.ts
import { mkdirSync as mkdirSync7, readFileSync as readFileSync5, writeFileSync as writeFileSync3 } from "node:fs";
import path10 from "node:path";

// src/diff.ts
function parseSnapshot(text) {
  const snap = { items: [], comps: /* @__PURE__ */ new Map() };
  let comp = null;
  let layer = null;
  let inItems = false;
  for (const line of text.split("\n")) {
    if (line === "@I") {
      inItems = true;
    } else if (line.startsWith("@C ")) {
      inItems = false;
      const sp = line.indexOf(" ", 3);
      comp = { header: line.slice(sp + 1), markers: [], layers: /* @__PURE__ */ new Map() };
      snap.comps.set(line.slice(3, sp), comp);
      layer = null;
    } else if (line.startsWith("@L ") && comp) {
      let key = line.slice(3);
      while (comp.layers.has(key)) key += "'";
      layer = [];
      comp.layers.set(key, layer);
    } else if (inItems) {
      if (line) snap.items.push(line);
    } else if (layer) {
      layer.push(line);
    } else if (comp && line.startsWith("marker ")) {
      comp.markers.push(line);
    }
  }
  return snap;
}
function lineDiff(a, b) {
  if (a.length * b.length > 4e6) {
    const sa = new Set(a);
    const sb = new Set(b);
    return [...a.filter((l) => !sb.has(l)).map((l) => "- " + l), ...b.filter((l) => !sa.has(l)).map((l) => "+ " + l)];
  }
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i3 = n - 1; i3 >= 0; i3--) for (let j2 = m - 1; j2 >= 0; j2--) dp[i3][j2] = a[i3] === b[j2] ? dp[i3 + 1][j2 + 1] + 1 : Math.max(dp[i3 + 1][j2], dp[i3][j2 + 1]);
  const res = [];
  let i2 = 0;
  let j = 0;
  while (i2 < n && j < m) {
    if (a[i2] === b[j]) {
      i2++;
      j++;
    } else if (dp[i2 + 1][j] >= dp[i2][j + 1]) res.push("- " + a[i2++]);
    else res.push("+ " + b[j++]);
  }
  while (i2 < n) res.push("- " + a[i2++]);
  while (j < m) res.push("+ " + b[j++]);
  return res;
}
var compName = (header) => /^COMP ('.*?') id=/.exec(header)?.[1] ?? header;
function diffSnapshots(before, after) {
  const out2 = [];
  const items = lineDiff(before.items, after.items);
  if (items.length) out2.push("project items:", ...items.map((l) => "  " + l));
  for (const [id, a] of before.comps) {
    if (!after.comps.has(id)) out2.push(`- comp ${compName(a.header)} id=${id} (removed, ${a.layers.size} layers)`);
  }
  for (const [id, b] of after.comps) {
    const a = before.comps.get(id);
    if (!a) {
      out2.push(`+ comp ${compName(b.header)} id=${id} (new)`);
      for (const lines of b.layers.values()) out2.push("    + " + lines[0].trim());
      continue;
    }
    const body = [];
    if (a.header !== b.header) body.push("  - " + a.header, "  + " + b.header);
    for (const l of lineDiff(a.markers, b.markers)) body.push("  " + l);
    for (const [key, la] of a.layers) if (!b.layers.has(key)) body.push("  - " + la[0].trim() + "  (removed)");
    const moved = [];
    for (const [key, lb] of b.layers) {
      const la = a.layers.get(key);
      if (!la) {
        body.push("  + " + lb[0].trim() + "  (new)");
        continue;
      }
      const ia = /^#(\d+) /.exec(la[0])?.[1];
      const ib = /^#(\d+) /.exec(lb[0])?.[1];
      const d = lineDiff([la[0].replace(/^#\d+ /, ""), ...la.slice(1)], [lb[0].replace(/^#\d+ /, ""), ...lb.slice(1)]);
      if (ia !== ib) moved.push(`${/^#\d+ ('.*?') \[/.exec(lb[0])?.[1] ?? key} #${ia}->#${ib}`);
      if (!d.length) continue;
      body.push("  ~ " + lb[0].trim());
      for (const l of d) body.push("      " + l.slice(0, 2) + l.slice(2).trim());
    }
    if (moved.length) body.push("  layer order: " + moved.join(", "));
    if (body.length) out2.push(`comp ${compName(b.header)} id=${id}:`, ...body);
  }
  return out2;
}

// src/commands/script.ts
async function cmdRun(argv) {
  const usage = "usage: ae run script.jsx [--log file] [--ro|--undo] [--no-rollback] [--timeout s] [--diff] [--ab Comp --frames 0,30,60 [--res r] [--crop x,y,w,h] [--cols N] [--width px]]";
  const p = parseArgs(argv, "run", ["--log", "--timeout", "--ab", "--frames", "--res", "--crop", "--cols", "--width"], ["--ro", "--undo", "--no-rollback", "--diff"]);
  let script = p.pos[p.pos.length - 1] ?? "";
  if (!script) die(usage);
  if (!isFile(script)) die("no such file: " + script);
  script = abspath(script);
  const ab = str(p, "--ab");
  if (!!ab !== !!str(p, "--frames")) die("--ab and --frames go together: " + usage);
  const frames = ab ? parseFrames(str(p, "--frames")) : [];
  const res = str(p, "--res", "half");
  if (!RES.includes(res)) die("--res must be full|half|third|quarter");
  const crop = str(p, "--crop") ? parseBox(str(p, "--crop"), "--crop") : null;
  let log = str(p, "--log");
  if (!log) {
    log = script.startsWith(TOOLS + path10.sep) ? path10.join(WORK, "logs", path10.basename(script).replace(/\.jsx$/, "") + ".log") : script.replace(/\.jsx$/, "") + ".log";
  }
  log = abspath(log);
  let undo;
  if (p.opts["--ro"]) undo = false;
  else if (p.opts["--undo"]) undo = true;
  else undo = !/AE\.(run|peek)\s*\(|app\.beginUndoGroup\s*\(/.test(readFileSync5(script, "utf8"));
  const timeout = p.opts["--timeout"] !== void 0 ? seconds(p.opts["--timeout"]) : void 0;
  const abDir = path10.join(WORK, "ab", ab.replace(/[^A-Za-z0-9_-]/g, "_"));
  let beforeCells = [];
  if (ab) {
    const b = await snapFrames(ab, frames, abDir, "before", res, crop);
    if (b.code) return b.code;
    beforeCells = b.cells;
  }
  const diffDir = path10.join(WORK, "diff");
  const diff = p.opts["--diff"] ? { before: path10.join(diffDir, "before.txt"), after: path10.join(diffDir, "after.txt") } : void 0;
  if (diff) mkdirSync7(diffDir, { recursive: true });
  const code = await runJsx(script, log, { undo, label: path10.basename(script), timeout, rollback: !p.opts["--no-rollback"], exprCheck: !p.opts["--ro"], diff });
  if (diff && (code === 0 || code === 1) && isFile(diff.before) && isFile(diff.after)) {
    const lines = diffSnapshots(parseSnapshot(readFileSync5(diff.before, "utf8")), parseSnapshot(readFileSync5(diff.after, "utf8")));
    out(lines.length ? "DIFF\n" + lines.join("\n") : "DIFF no changes");
  }
  if (ab && code === 0) {
    const a = await snapFrames(ab, frames, abDir, "after", res, crop);
    if (a.code) return a.code;
    const cells = [];
    beforeCells.forEach((c, i2) => {
      cells.push({ label: "before " + c.label, file: c.file });
      if (a.cells[i2]) cells.push({ label: "after " + a.cells[i2].label, file: a.cells[i2].file });
    });
    const sheet = path10.join(abDir, "ab_sheet.png");
    makeSheet(sheet, int(p, "--cols", 4), int(p, "--width", 480), cells);
    out("SHEET " + sheet);
  }
  return code;
}
async function cmdEval(argv) {
  const usage = "usage: ae eval 'js code' [--ro] [--no-rollback] [--timeout s]   (the value of the last expression is logged)";
  let undo = true;
  let rollback = true;
  let timeout;
  const lines = [];
  for (let i2 = 0; i2 < argv.length; i2++) {
    const a = argv[i2];
    if (a === "--ro") undo = false;
    else if (a === "--no-rollback") rollback = false;
    else if (a === "--timeout") timeout = seconds(argv[++i2] ?? true);
    else if (/^--[a-z][a-z-]*$/.test(a)) die(`unknown option ${a}: ${usage}`);
    else lines.push(a);
  }
  const code = lines.join("\n");
  if (!code) die(usage);
  const dir = path10.join(WORK, "eval");
  mkdirSync7(dir, { recursive: true });
  const f = path10.join(dir, "eval.jsx");
  writeFileSync3(f, evalScript(code));
  return runJsx(f, path10.join(dir, "eval.log"), { undo, label: "ae eval", rollback, exprCheck: undo, timeout });
}
async function cmdCheck(argv) {
  if (!argv.length) die("usage: ae check script.jsx [more.jsx ...]");
  mkdirSync7(path10.join(WORK, "run"), { recursive: true });
  let code = 0;
  for (const f of argv) {
    if (!isFile(f)) {
      process.stderr.write(`ae: no such file: ${f}
`);
      code = 2;
      continue;
    }
    if (prep(f, path10.join(WORK, "run", "check.prep.jsx"), LIB)) out("ok: " + f);
    else code = 2;
  }
  return code;
}

// src/commands/setup.ts
import { mkdirSync as mkdirSync8, readdirSync as readdirSync4, readFileSync as readFileSync6 } from "node:fs";
import os from "node:os";
import path11 from "node:path";
async function cmdDoctor() {
  let fails = 0;
  const ok = (m) => out("ok    " + m);
  const warn = (m) => out("WARN  " + m);
  const fail = (m) => {
    out("FAIL  " + m);
    fails++;
  };
  const app2 = aeApp();
  const pref = "Settings > Scripting & Expressions > Allow Scripts to Write Files and Access Network";
  if (os.platform() === "darwin") ok("macOS " + run("sw_vers", ["-productVersion"]).stdout.trim());
  else fail("macOS only (AE is driven through osascript)");
  ok("node " + process.versions.node);
  for (const tool of ["ffmpeg", "ffprobe"]) {
    if (has(tool)) ok(tool);
    else warn(`${tool} not found (needed by snap --sheet, sheet, frames, probe, selftest): brew install ffmpeg`);
  }
  try {
    mkdirSync8(WORK, { recursive: true });
    ok("work dir " + WORK);
  } catch {
    fail(`cannot write the work dir ${WORK} (set AE_TMP)`);
  }
  if ([`/Applications/${app2}/${app2}.app`, `/Applications/${app2}.app`].some(isDir)) ok(`app '${app2}'`);
  else warn(`'${app2}' not found in /Applications (set AE_APP to the app name)`);
  const prefs = prefsFile(app2);
  if (prefs) {
    const text = readFileSync6(prefs, "utf8").replace(/\r/g, "\n");
    const m = /"Pref_SCRIPTING_FILE_NETWORK_SECURITY" = "?(\d+)"?/.exec(text);
    if (m && Number(m[1]) === 1) ok(`scripts may write files (prefs ${path11.basename(prefs)})`);
    else if (m) fail(`scripts may not write files, so ae never sees the log. In AE: ${pref}`);
    else warn(`could not read the scripting pref in ${prefs}; make sure ${pref} is on`);
  } else {
    warn(`AE prefs not found; make sure ${pref} is on`);
  }
  if (!has("osascript")) {
    fail("osascript not found");
  } else if (!aeRunning()) {
    warn(`'${app2}' is not running: start it and run ae doctor again to test the connection`);
  } else {
    const captured = await captureStderr(() => runSnippet("doctor", "doctor", 'log("AE " + app.version);\n', { undo: false, label: "ae doctor", quiet: true, timeout: 120 }));
    const { code, log } = captured.value;
    if (code === 0) {
      ok("round trip: " + (readLog(log).split("\n").find((l) => l.startsWith("AE ")) ?? ""));
    } else if (/-1743|Not authorized|not allowed/.test(captured.stderr)) {
      fail(`macOS blocks this terminal from controlling AE. System Settings > Privacy & Security > Automation: allow your terminal app to control '${app2}'`);
    } else {
      fail("round trip failed (a modal dialog open in AE is the usual cause):");
      for (const l of captured.stderr.trim().split("\n")) out("      " + l);
    }
  }
  if (fails === 0) {
    out("no failures");
    return 0;
  }
  return 1;
}
function prefsFile(app2) {
  const year = /(20\d\d)$/.exec(app2);
  if (!year) return "";
  const major = Number(year[1]) - 2e3;
  const dir = path11.join(os.homedir(), "Library/Preferences/Adobe/After Effects");
  let best = -1;
  let ver = "";
  try {
    for (const d of readdirSync4(dir)) {
      const m = new RegExp(`^${major}\\.(\\d+)$`).exec(d);
      if (m && Number(m[1]) > best) {
        best = Number(m[1]);
        ver = d;
      }
    }
  } catch {
    return "";
  }
  const f = ver ? path11.join(dir, ver, `Adobe After Effects ${ver} Prefs.txt`) : "";
  return f && isFile(f) ? f : "";
}
async function captureStderr(fn) {
  const orig = process.stderr.write.bind(process.stderr);
  let buf = "";
  process.stderr.write = ((chunk2) => {
    buf += typeof chunk2 === "string" ? chunk2 : Buffer.from(chunk2).toString();
    return true;
  });
  try {
    return { value: await fn(), stderr: buf };
  } finally {
    process.stderr.write = orig;
  }
}
async function cmdSelftest(argv) {
  const keep = argv[0] === "--keep";
  if (!aeRunning()) {
    err(`ae: '${aeApp()}' is not running`);
    return 3;
  }
  need("ffmpeg");
  mkdirSync8(path11.join(WORK, "logs"), { recursive: true });
  const clip = path11.join(WORK, "__aetools_clip.mp4");
  if (!isFile(clip)) {
    const src = ["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=6"];
    const x264 = run("ffmpeg", ["-v", "error", "-y", ...src, "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    if (x264.status !== 0 && run("ffmpeg", ["-v", "error", "-y", ...src, "-c:v", "h264_videotoolbox", clip], { stdio: ["ignore", "inherit", "inherit"] }).status !== 0) {
      die("ffmpeg could not create " + clip);
    }
  }
  let code = await runJsx(path11.join(TOOLS, "tests", "selftest.jsx"), path11.join(WORK, "logs", "selftest.log"), { undo: false, label: "selftest.jsx" });
  if (code === 0) code = await rollbackRoundTrip();
  if (!keep) {
    const c = await runJsx(path11.join(TOOLS, "tests", "cleanup.jsx"), path11.join(WORK, "logs", "cleanup.log"), { undo: false, label: "cleanup.jsx", quiet: true });
    if (c === 0) err("ae: cleanup done");
  }
  return code;
}
async function rollbackRoundTrip() {
  const T = 'AE.comp("__aetools_test")';
  const CHECK = `function check(name, ok, info) { log((ok ? "PASS " : "ERR FAIL ") + name + (info === undefined ? "" : "  " + AE.str(info))); }
`;
  const probe = (name, body) => runSnippet("selftest", name, `AE.run(${jsstr(name)}, function () { ${body} throw new Error("expected by the self-test"); });
`, { undo: false, label: name, quiet: true, rollback: true });
  const keep = await runSnippet("selftest", "rollback_keep", `AE.run("rollback keep", function () { ${T}.comment = "keep"; });
`, { undo: false, label: "rollback keep", quiet: true, rollback: true });
  if (keep.code) return keep.code;
  err("ae: two runs that fail on purpose follow (their ERR lines are expected)");
  const changed = await probe("rollback probe", `${T}.comment = "changed";`);
  const empty2 = await probe("rollback empty", "");
  const rolled = [changed, empty2].every((r2) => r2.code === 1 && readLog(r2.log).includes("ROLLED BACK"));
  const r = await runSnippet(
    "selftest",
    "rollback_check",
    CHECK + `check("rollback undoes a failed run, and nothing before it", ${rolled} && ${T}.comment === "keep", [${rolled}, ${T}.comment]);
${T}.comment = "";
`,
    { undo: false, label: "rollback check" }
  );
  return r.code;
}
async function cmdCompletion(argv) {
  if (argv[0] !== "zsh") die('usage: ae completion zsh   (then add  eval "$(ae completion zsh)"  to ~/.zshrc)');
  process.stdout.write(readFileSync6(path11.join(TOOLS, "completions", "_ae"), "utf8"));
  return 0;
}
async function cmdNames(argv) {
  let code;
  if (argv[0] === "comps") code = 'var __a = AE.comps(); for (var __i = 0; __i < __a.length; __i++) { log("N " + __a[__i].name); }\n';
  else if (argv[0] === "layers") code = `var __c = AE.comp(${jsstr(argv[1] ?? "")}); for (var __i = 1; __i <= __c.numLayers; __i++) { log("N " + __c.layer(__i).name); }
`;
  else return 2;
  if (!aeRunning()) return 0;
  const r = await captureStderr(() => runSnippet("complete", "names", code, { undo: false, label: "ae complete", quiet: true, timeout: 3 }));
  if (r.value.code) return 0;
  const names = [...new Set(readLog(r.value.log).split("\n").filter((l) => l.startsWith("N ")).map((l) => l.slice(2)))].sort();
  if (names.length) out(names.join("\n"));
  return 0;
}
function looksLikeExtendScript(src) {
  if (/^\s*(import|export)\s/m.test(src) || /\bReact\b|\bfrom\s+["']/.test(src)) return false;
  return /\bAE\.\w|\bapp\.(project|beginUndoGroup|endUndoGroup|version)\b|\b(CompItem|FootageItem|FolderItem|AVLayer|TextLayer|ShapeLayer)\b|^\s*(#|\/\/@)(include|target)\b|\$\.(writeln|write|sleep|fileName|global)\b/m.test(src);
}
async function cmdHook() {
  let input = {};
  try {
    input = JSON.parse(readFileSync6(0, "utf8") || "{}");
  } catch {
    return 0;
  }
  const file = input.tool_input?.file_path ?? "";
  if (!file.endsWith(".jsx") || file.includes(`${path11.sep}node_modules${path11.sep}`) || !isFile(file)) return 0;
  const src = readFileSync6(file, "utf8").replace(/^﻿/, "");
  if (!looksLikeExtendScript(src)) return 0;
  const { errors, warnings } = check(src, path11.basename(file), LIB);
  if (errors.length) {
    err(`ae check: ${file} would fail in After Effects (ExtendScript is ES3). Fix before running it:
` + [...errors, ...warnings].join("\n"));
    return 2;
  }
  if (warnings.length) {
    out(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: `ae check warnings for ${file}:
` + warnings.join("\n") } }));
  }
  return 0;
}

// src/commands/graph.ts
import path13 from "node:path";

// src/plot.ts
import { mkdirSync as mkdirSync9, renameSync as renameSync3, rmSync as rmSync4, writeFileSync as writeFileSync4 } from "node:fs";
import path12 from "node:path";
import { deflateSync } from "node:zlib";
var BG = [24, 24, 24];
var PANEL = [34, 34, 34];
var GRID = [58, 58, 58];
var ZERO = [95, 95, 95];
var MARK = [120, 110, 60];
var Raster = class {
  w;
  h;
  data;
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 3);
  }
  set(x, y, c) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i2 = (y * this.w + x) * 3;
    this.data[i2] = c[0];
    this.data[i2 + 1] = c[1];
    this.data[i2 + 2] = c[2];
  }
  rect(x0, y0, x1, y1, c) {
    for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) this.set(x, y, c);
  }
  /** Line of thickness `t` (a square brush along a DDA walk). */
  line(x0, y0, x1, y1, c, t = 1, dash = 0) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    const r = Math.floor(t / 2);
    for (let i2 = 0; i2 <= n; i2++) {
      if (dash && Math.floor(i2 / dash) % 2 === 1) continue;
      const x = x0 + (x1 - x0) * i2 / n;
      const y = y0 + (y1 - y0) * i2 / n;
      for (let dy = -r; dy <= t - 1 - r; dy++) for (let dx = -r; dx <= t - 1 - r; dx++) this.set(x + dx, y + dy, c);
    }
  }
};
var CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 4294967295;
  for (let i2 = 0; i2 < buf.length; i2++) c = CRC[(c ^ buf[i2]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function chunk(type, data2) {
  const b = Buffer.alloc(12 + data2.length);
  b.writeUInt32BE(data2.length, 0);
  b.write(type, 4, "ascii");
  Buffer.from(data2).copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data2.length)), 8 + data2.length);
  return b;
}
function encodePng(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}
function fmt(v) {
  if (!isFinite(v)) return "?";
  const a = Math.abs(v);
  if (a >= 1e3) return String(Math.round(v));
  if (a >= 10) return String(Math.round(v * 10) / 10);
  if (a >= 0.1 || a === 0) return String(Math.round(v * 100) / 100);
  return v.toPrecision(2);
}
var hex = (c) => "0x" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
function renderChart(file, ch) {
  const { width: W, height: H } = ch;
  const r = new Raster(W, H);
  r.rect(0, 0, W, H, BG);
  const labels = [];
  const L = 78;
  const R = W - 16;
  const top = 34;
  const bottom = H - 28;
  const gap = 26;
  const ph = (bottom - top - gap * (ch.panels.length - 1)) / ch.panels.length;
  const span = ch.xTo - ch.xFrom || 1;
  const X = (f) => L + (f - ch.xFrom) / span * (R - L);
  labels.push({ x: 8, y: 8, text: ch.title, color: "white", size: 16 });
  ch.panels.forEach((pn, pi) => {
    const y0 = top + pi * (ph + gap);
    const y1 = y0 + ph;
    r.rect(L, y0, R, y1, PANEL);
    let lo = Infinity;
    let hi = -Infinity;
    for (const s2 of pn.series) for (const [, v] of s2.points) if (isFinite(v)) lo = Math.min(lo, v), hi = Math.max(hi, v);
    if (!isFinite(lo)) lo = 0, hi = 1;
    if (hi - lo < 1e-9) lo -= 1, hi += 1;
    const pad = (hi - lo) * 0.06;
    lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
    hi += pad;
    const Y = (v) => y1 - (v - lo) / (hi - lo) * (y1 - y0);
    for (let g = 0; g <= 4; g++) {
      const v = lo + (hi - lo) * g / 4;
      r.line(L, Y(v), R, Y(v), GRID);
      labels.push({ x: 6, y: Y(v) - 7, text: fmt(v), color: "0xaaaaaa", size: 12 });
    }
    if (lo < 0 && hi > 0) r.line(L, Y(0), R, Y(0), ZERO);
    for (const m of ch.marks) if (m >= ch.xFrom && m <= ch.xTo) r.line(X(m), y0, X(m), y1, MARK, 1, 4);
    for (const s2 of pn.series) {
      for (let i2 = 1; i2 < s2.points.length; i2++) {
        const [fa, va] = s2.points[i2 - 1];
        const [fb, vb] = s2.points[i2];
        if (isFinite(va) && isFinite(vb)) r.line(X(fa), Y(va), X(fb), Y(vb), s2.color, 2);
      }
    }
    let lx = L + 8;
    labels.push({ x: lx, y: y0 + 6, text: pn.title + (pn.unit ? " (" + pn.unit + ")" : ""), color: "white", size: 13 });
    lx += (pn.title.length + (pn.unit ? pn.unit.length + 3 : 0)) * 8 + 16;
    for (const s2 of pn.series) {
      if (pn.series.length < 2) break;
      labels.push({ x: lx, y: y0 + 6, text: s2.name, color: hex(s2.color), size: 13 });
      lx += s2.name.length * 8 + 14;
    }
  });
  for (const m of ch.marks) if (m >= ch.xFrom && m <= ch.xTo) labels.push({ x: X(m) - 12, y: bottom + 8, text: "f" + fmt(m), color: "0xd8c870", size: 12 });
  labels.push({ x: L, y: H - 14, text: "f" + fmt(ch.xFrom), color: "0xaaaaaa", size: 11 });
  labels.push({ x: R - 40, y: H - 14, text: "f" + fmt(ch.xTo), color: "0xaaaaaa", size: 11 });
  mkdirSync9(path12.dirname(file), { recursive: true });
  const png = encodePng(W, H, r.data);
  const font2 = labelFont();
  if (!font2 || !has("ffmpeg")) {
    writeFileSync4(file, png);
    return false;
  }
  const plain = file.replace(/\.png$/i, "") + ".plain.png";
  writeFileSync4(plain, png);
  const safe = (s2) => s2.replace(/[^A-Za-z0-9 ._#=+/()-]/g, "_");
  const vf = labels.map((l) => `drawtext=fontfile='${font2}':text='${safe(l.text)}':x=${Math.round(l.x)}:y=${Math.round(l.y)}:fontsize=${l.size}:fontcolor=${l.color}`).join(",");
  const res = run("ffmpeg", ["-v", "error", "-y", "-i", plain, "-vf", vf, "-frames:v", "1", "-update", "1", file]);
  if (res.status !== 0) {
    renameSync3(plain, file);
    return false;
  }
  rmSync4(plain, { force: true });
  return true;
}

// src/commands/graph.ts
var safeName = (s2) => s2.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "x";
function parseGraph(log) {
  const g = { title: "", fps: 25, spatial: false, color: false, from: 0, to: 0, step: 1, keys: [], samples: [] };
  for (const line of log.split("\n")) {
    if (line.startsWith("PROP ")) {
      const m = /^PROP (.*) fps=([\d.]+) spatial=(\d) color=(\d)$/.exec(line);
      if (m) {
        g.title = m[1];
        g.fps = Number(m[2]);
        g.spatial = m[3] === "1";
        g.color = m[4] === "1";
      }
    } else if (line.startsWith("RANGE ")) {
      [g.from, g.to, g.step] = line.slice(6).split(" ").map(Number);
    } else if (line.startsWith("KEY ")) {
      g.keys.push({ frame: parseFloat(line.slice(4)), text: line.slice(4) });
    } else if (line.startsWith("S ")) {
      const [f, v] = line.slice(2).split(" ");
      g.samples.push({ frame: Number(f), v: v.split(",").map(Number) });
    }
  }
  return g;
}
var DIM_COLORS = [
  [236, 92, 92],
  [98, 206, 104],
  [96, 150, 245],
  [230, 200, 80]
];
function speeds(g) {
  const res = [];
  for (let i2 = 1; i2 < g.samples.length; i2++) {
    const a = g.samples[i2 - 1];
    const b = g.samples[i2];
    const dt = (b.frame - a.frame) / g.fps;
    const d = b.v.map((x, k) => (x - a.v[k]) / dt);
    res.push({ frame: (a.frame + b.frame) / 2, v: g.spatial ? [Math.hypot(...d)] : d.map(Math.abs) });
  }
  return res;
}
function segments(g) {
  const res = [];
  const sp = speeds(g);
  for (let k = 1; k < g.keys.length; k++) {
    const f0 = g.keys[k - 1].frame;
    const f12 = g.keys[k].frame;
    const inSeg = sp.filter((s2) => s2.frame > f0 && s2.frame < f12);
    const s0 = g.samples.find((s2) => Math.abs(s2.frame - f0) < 1e-6);
    const s1 = g.samples.find((s2) => Math.abs(s2.frame - f12) < 1e-6);
    if (!inSeg.length || !s0 || !s1) continue;
    const mag = inSeg.map((s2) => Math.hypot(...s2.v));
    const change = s1.v.map((x, i2) => x - s0.v[i2]);
    const avg = mag.reduce((a, m) => a + m, 0) / mag.length;
    let pi = 0;
    for (let i2 = 1; i2 < mag.length; i2++) if (mag[i2] > mag[pi]) pi = i2;
    const peak = mag[pi];
    const at2 = Math.round((inSeg[pi].frame - f0) / (f12 - f0) * 100);
    const ch = change.length === 1 ? fmt(change[0]) : "[" + change.map(fmt).join(",") + "]";
    if (peak < 1e-9) res.push(`f${fmt(f0)}->f${fmt(f12)}  no change (hold or equal values)`);
    else if (peak / (avg || 1) < 1.05) res.push(`f${fmt(f0)}->f${fmt(f12)}  change ${ch}  constant speed ${fmt(avg)}/s (linear)`);
    else res.push(`f${fmt(f0)}->f${fmt(f12)}  change ${ch}  avg ${fmt(avg)}/s  peak ${fmt(peak)}/s at f${fmt(inSeg[pi].frame)} (${at2}% in)  peak/avg ${(peak / (avg || 1)).toFixed(2)}`);
  }
  return res;
}
async function cmdGraph(argv) {
  const usage = 'usage: ae graph "Comp" "Layer" "Transform/Position" [--from f] [--to f] [--step f] [--out file.png] [--width px] [--height px]';
  const p = parseArgs(argv, "graph", ["--from", "--to", "--step", "--out", "--width", "--height"]);
  const [comp, layer, prop] = p.pos;
  if (!comp || !layer || !prop || p.pos.length > 3) die(usage);
  const opt2 = (name) => {
    if (p.opts[name] === void 0) return "null";
    const v = Number(str(p, name));
    if (str(p, name) === "" || !isFinite(v)) die(`${name} must be a number, got '${str(p, name)}'`);
    return String(v);
  };
  const code = `var __c = AE.comp(${jsstr(comp)});
var __p = AE.prop(AE.layer(__c, ${/^\d+$/.test(layer) ? Number(layer) : jsstr(layer)}), ${jsstr(prop)});
log(AE.graphData(__p, ${opt2("--from")}, ${opt2("--to")}, ${opt2("--step")}));
`;
  const r = await runSnippet("graph", "graph", code, { undo: false, label: "ae graph", quiet: true });
  if (r.code) return r.code;
  const g = parseGraph(readLog(r.log));
  if (g.samples.length < 2) die("graph: not enough samples");
  const dims = g.samples[0].v.length;
  const names = g.color ? ["r", "g", "b", "a"] : dims === 1 ? ["value"] : ["x", "y", "z"];
  const valueSeries = [];
  for (let d = 0; d < dims; d++) valueSeries.push({ name: names[d] ?? "d" + d, color: DIM_COLORS[d % 4], points: g.samples.map((s2) => [s2.frame, s2.v[d]]) });
  const sp = speeds(g);
  const speedSeries = [];
  for (let d = 0; d < sp[0].v.length; d++) {
    speedSeries.push({ name: g.spatial ? "speed" : names[d] ?? "d" + d, color: g.spatial ? [240, 240, 240] : DIM_COLORS[d % 4], points: sp.map((s2) => [s2.frame, s2.v[d]]) });
  }
  const file = abspath(str(p, "--out") || path13.join(WORK, "graph", `${safeName(comp)}_${safeName(layer)}_${safeName(prop)}.png`));
  const labelled = renderChart(file, {
    title: g.title.replace(/'/g, ""),
    width: int(p, "--width", 1e3),
    height: int(p, "--height", 560),
    xFrom: g.from,
    xTo: g.to,
    marks: g.keys.map((k) => k.frame),
    panels: [
      { title: "value", series: valueSeries },
      { title: g.spatial ? "speed" : "speed per dimension", unit: "/s", series: speedSeries }
    ]
  });
  out(`${g.title}  f${fmt(g.from)}..f${fmt(g.to)}, a sample every ${fmt(g.step)}f`);
  if (g.keys.length) out("keys  " + g.keys.map((k) => "f" + k.text).join(" | "));
  else out("no keys");
  for (const s2 of segments(g)) out(s2);
  if (!labelled) err("ae: graph written without labels (needs ffmpeg and a system font)");
  out("GRAPH " + file);
  return 0;
}

// src/commands/project.ts
import { mkdirSync as mkdirSync10, readFileSync as readFileSync7, writeFileSync as writeFileSync5 } from "node:fs";
import path14 from "node:path";
var compExpr = (name) => `AE.comp(${name ? jsstr(name) : "null"})`;
async function cmdSel(argv) {
  const p = parseArgs(argv, "sel", [], [], () => die("usage: ae sel"));
  if (p.pos.length) die("usage: ae sel");
  return (await runSnippet("sel", "sel", "log(AE.sel());\n", { undo: false, label: "ae sel" })).code;
}
async function cmdMarkers(argv) {
  const p = parseArgs(argv, "markers", [], ["--all"]);
  if (p.pos.length > 1) die('usage: ae markers ["Comp"] [--all]');
  const comps = p.opts["--all"] ? "AE.comps()" : `[${compExpr(p.pos[0])}]`;
  return (await runSnippet("markers", "markers", `log(AE.markerReport(${comps}));
`, { undo: false, label: "ae markers" })).code;
}
async function cmdMark(argv) {
  const usage = 'usage: ae mark "Comp" frame "comment" [--layer name] [--dur frames] [--label 0-16]';
  const p = parseArgs(argv, "mark", ["--layer", "--dur", "--label"]);
  const [comp, frame, comment] = p.pos;
  if (!comp || frame === void 0 || p.pos.length > 3) die(usage);
  if (!/^\d+(\.\d+)?$/.test(frame)) die(`frame must be a number, got '${frame}'`);
  const layer = str(p, "--layer");
  const opts = `{duration: ${int(p, "--dur", 0)}${p.opts["--label"] ? ", label: " + int(p, "--label", 0) : ""}}`;
  const code = `var __c = ${compExpr(comp)};
var __t = ${layer ? `AE.layer(__c, ${jsstr(layer)})` : "__c"};
AE.marker(__t, ${Number(frame)}, ${jsstr(comment ?? "")}, ${opts});
log("marker at f" + ${Number(frame)} + " on " + (__t === __c ? "comp '" + __c.name + "'" : "#" + __t.index + " '" + __t.name + "'"));
`;
  return (await runSnippet("markers", "mark", code, { undo: true, label: "ae mark", rollback: true })).code;
}
async function cmdHealth(argv) {
  const p = parseArgs(argv, "health", ["--safe"], ["--all"]);
  if (p.pos.length > 1) die('usage: ae health ["Comp"] [--all] [--safe %]');
  const safe = int(p, "--safe", 0);
  if (safe < 0 || safe >= 50) die("--safe is a margin in % of each side (0-49)");
  let comps;
  if (p.opts["--all"]) comps = "AE.comps()";
  else if (p.pos[0]) comps = `[${compExpr(p.pos[0])}]`;
  else comps = '(app.project.activeItem instanceof CompItem ? [app.project.activeItem] : (log("(no active comp: project checks only; name a comp or use --all)"), []))';
  return (await runSnippet("health", "health", `log(AE.health(${comps}, {safe: ${safe}}));
`, { undo: false, label: "ae health" })).code;
}
var SCOPES = ["name", "text", "expr", "file", "effect", "marker"];
async function cmdFind(argv) {
  const usage = `usage: ae find "text" [--in ${SCOPES.join(",")}] [--comp "Comp"] [--regex]`;
  const p = parseArgs(argv, "find", ["--in", "--comp"], ["--regex"]);
  if (p.pos.length !== 1 || !p.pos[0]) die(usage);
  const scopes = str(p, "--in", SCOPES.join(","));
  for (const s2 of scopes.split(",")) if (!SCOPES.includes(s2)) die(`--in: unknown scope '${s2}' (${SCOPES.join(",")})`);
  if (p.opts["--regex"]) {
    try {
      new RegExp(p.pos[0]);
    } catch (e) {
      die(`bad regex: ${e.message}`);
    }
  }
  const comp = str(p, "--comp");
  const code = `log(AE.find(${jsstr(p.pos[0])}, {regex: ${!!p.opts["--regex"]}, scopes: ${jsstr(scopes)}, comp: ${comp ? jsstr(comp) : "null"}}));
`;
  return (await runSnippet("find", "find", code, { undo: false, label: "ae find" })).code;
}
var EFFECTS_CACHE = path14.join(WORK, "effects.tsv");
async function loadEffects(refresh) {
  if (!refresh && isFile(EFFECTS_CACHE)) return parseEffects(readFileSync7(EFFECTS_CACHE, "utf8"));
  if (!aeRunning() && isFile(EFFECTS_CACHE)) {
    err("ae: AE is not running; using the cached effect list");
    return parseEffects(readFileSync7(EFFECTS_CACHE, "utf8"));
  }
  const code = 'var __e = app.effects; log("V\\t" + app.version); for (var __i = 0; __i < __e.length; __i++) { log("E\\t" + __e[__i].matchName + "\\t" + __e[__i].displayName + "\\t" + __e[__i].category); }\n';
  const r = await runSnippet("effects", "effects", code, { undo: false, label: "ae effects", quiet: true });
  if (r.code) return r.code;
  const text = readLog(r.log);
  mkdirSync10(WORK, { recursive: true });
  writeFileSync5(EFFECTS_CACHE, text);
  return parseEffects(text);
}
function parseEffects(text) {
  const res = [];
  for (const line of text.split("\n")) {
    const f = line.split("	");
    if (f[0] === "E" && f.length >= 4 && f[1]) res.push({ matchName: f[1], displayName: f[2], category: f[3] });
  }
  return res;
}
function searchEffects(all, words) {
  const w = words.map((x) => x.toLowerCase());
  return all.filter((e) => w.every((x) => `${e.displayName}	${e.matchName}	${e.category}`.toLowerCase().includes(x))).sort((a, b) => a.category.localeCompare(b.category) || a.displayName.localeCompare(b.displayName));
}
async function cmdEffects(argv) {
  const p = parseArgs(argv, "effects", [], ["--refresh"]);
  const all = await loadEffects(!!p.opts["--refresh"]);
  if (typeof all === "number") return all;
  const hits = searchEffects(all, p.pos);
  if (!hits.length) {
    err(`ae: no effect matches '${p.pos.join(" ")}' (${all.length} effects; ae effects --refresh after installing plugins)`);
    return 1;
  }
  const w = Math.min(40, Math.max(...hits.map((e) => e.displayName.length)));
  for (const e of hits) out(`${e.displayName.padEnd(w)}  ${e.matchName}  [${e.category || "-"}]`);
  return 0;
}

// src/mcp.ts
import { spawn as spawn4 } from "node:child_process";
import { mkdirSync as mkdirSync11, readFileSync as readFileSync8, statSync as statSync5, writeFileSync as writeFileSync6 } from "node:fs";
import path15 from "node:path";
import { createInterface } from "node:readline";
var VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
var MAX_IMAGE = 4 * 1024 * 1024;
var MAX_IMAGES = 6;
var S = (description) => ({ type: "string", description });
var N2 = (description) => ({ type: "number", description });
var B = (description) => ({ type: "boolean", description });
var RES2 = { type: "string", enum: ["full", "half", "third", "quarter"], description: "render resolution (default half)" };
var s = (v) => v === void 0 || v === null ? "" : String(v);
var opt = (flag2, v) => v === void 0 || v === null || v === "" ? [] : [flag2, String(v)];
var flag = (f, v) => v ? [f] : [];
var prefixed = (prefix) => (lines) => lines.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
var pngLines = (lines) => lines.filter((l) => l.endsWith(".png") && path15.isAbsolute(l));
function scriptFile(code, name, dflt) {
  const dir = path15.join(WORK, "mcp");
  mkdirSync11(dir, { recursive: true });
  const f = path15.join(dir, (s(name).replace(/[^A-Za-z0-9_-]+/g, "_") || dflt) + ".jsx");
  writeFileSync6(f, code);
  return f;
}
function docs() {
  const md = readFileSync8(path15.join(TOOLS, "skills", "after-effects", "SKILL.md"), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
  return "In this MCP server every `ae <command>` of the reference below is a tool (ae_run runs a script, ae_snap renders frames, ...). Paths in results are on the user's Mac.\n\n" + md;
}
var TOOLS_LIST = [
  {
    name: "ae_docs",
    title: "After Effects reference",
    description: "The full reference: the AE.* ExtendScript API, the ES3 rules the lint enforces, and the After Effects pitfalls. Read it once before writing a script.",
    props: {},
    readOnly: true,
    argv: () => ({ text: docs() })
  },
  {
    name: "ae_selection",
    title: "Selection and playhead",
    description: "What the user has selected in After Effects: the active comp, its playhead frame and work area, the selected layers, properties and keyframes, and the Project panel selection.",
    props: {},
    readOnly: true,
    argv: () => ["sel"]
  },
  {
    name: "ae_tree",
    title: "Project overview",
    description: "Every comp (folder, size, fps, duration, layers), then the layers of the active comp or of `main`.",
    props: { main: S("comp whose layers to list (default: the active comp)") },
    readOnly: true,
    argv: (a) => ["tree", ...opt("--main", a.main)]
  },
  {
    name: "ae_dump",
    title: "Comp details",
    description: "One comp in detail: layers with timing, transforms, text, effects with their values, every keyframe with its easing, expressions and their errors, markers.",
    props: {
      comp: S("comp name"),
      layer: S("only this layer"),
      depth: N2("recurse this many levels into precomps"),
      at: N2("comp frame for the values (default: the playhead)"),
      props: B("also every changed static value (shape contents, masks, text animators, layer styles)"),
      keys: B("include keyframes (default true)"),
      max_keys: N2("keyframes shown per property (default 30)"),
      raw_text: B("read expression-driven Source Text raw (one undo step)")
    },
    required: ["comp"],
    readOnly: true,
    argv: (a) => [
      "dump",
      s(a.comp),
      ...opt("--layer", a.layer),
      ...opt("--depth", a.depth),
      ...opt("--at", a.at),
      ...flag("--props", a.props),
      ...flag("--no-keys", a.keys === false),
      ...opt("--max-keys", a.max_keys),
      ...flag("--raw-text", a.raw_text)
    ]
  },
  {
    name: "ae_snap",
    title: "Render frames",
    description: "Render comp frames to PNG and return them as images (as one labelled contact sheet by default). Frames are comp frames: '8,44,90' or '0-120:30'.",
    props: {
      comp: S("comp name"),
      frames: S("frame list: 8,44,90 or 0-120:30"),
      res: RES2,
      crop: S("x,y,w,h in comp pixels: a close-up of one region"),
      sheet: B("one contact sheet instead of separate images (default true)"),
      cols: N2("sheet columns (default 4)"),
      width: N2("sheet cell width in px (default 640)")
    },
    required: ["comp", "frames"],
    readOnly: true,
    argv: (a) => ["snap", s(a.comp), s(a.frames), ...opt("--res", a.res), ...opt("--crop", a.crop), ...flag("--sheet", a.sheet !== false), ...opt("--cols", a.cols), ...opt("--width", a.width)],
    images: (l) => {
      const sheet = prefixed("SHEET ")(l);
      return sheet.length ? sheet : pngLines(l);
    }
  },
  {
    name: "ae_run",
    title: "Run a script",
    description: "Lint and run ExtendScript in After Effects as one undo step (the AE.* library is preloaded; ES3 only, see ae_docs). log(...) output comes back. A run that throws is rolled back. Afterwards expression errors in the comps it touched are reported. diff: also report what changed in the project.",
    props: {
      code: S("the script (ExtendScript, ES3)"),
      file: S("or: path of a .jsx file to run"),
      name: S("script name, used for the undo step and the file (default mcp_script)"),
      readonly: B("no undo group (for scripts that only read)"),
      diff: B("print what the script changed in the project (slow on big projects)"),
      ab_comp: S("render before/after frames of this comp as one sheet (needs ab_frames)"),
      ab_frames: S("frames for ab_comp: 0,60,120")
    },
    destructive: true,
    argv: (a) => {
      const file = a.code !== void 0 ? scriptFile(s(a.code), a.name, "mcp_script") : s(a.file);
      return ["run", file, ...flag("--ro", a.readonly), ...flag("--diff", a.diff), ...opt("--ab", a.ab_comp), ...opt("--frames", a.ab_frames)];
    },
    images: prefixed("SHEET ")
  },
  {
    name: "ae_eval",
    title: "Evaluate",
    description: 'Run a one-liner in After Effects: the value of the last expression is returned (AE.comp("Main").numLayers).',
    props: { code: S("ExtendScript expression or statements"), readonly: B("no undo group") },
    required: ["code"],
    destructive: true,
    argv: (a) => ["eval", s(a.code), ...flag("--ro", a.readonly)]
  },
  {
    name: "ae_check",
    title: "Lint a script",
    description: "Syntax and ExtendScript (ES3) lint without running anything.",
    props: { code: S("the script"), file: S("or: path of a .jsx file") },
    readOnly: true,
    argv: (a) => ["check", a.code !== void 0 ? scriptFile(s(a.code), "check", "check") : s(a.file)]
  },
  {
    name: "ae_markers",
    title: "Read markers",
    description: "Comp and layer markers with their comments, by frame. Users leave notes to the agent as markers.",
    props: { comp: S("comp name (default: the active comp)"), all: B("every comp in the project") },
    readOnly: true,
    argv: (a) => ["markers", ...a.comp ? [s(a.comp)] : [], ...flag("--all", a.all)]
  },
  {
    name: "ae_mark",
    title: "Add a marker",
    description: "Add a comp marker (or a layer marker) with a comment, e.g. to point the user at a change. Undoable.",
    props: { comp: S("comp name"), frame: N2("comp frame"), comment: S("marker text"), layer: S("put it on this layer"), duration: N2("length in frames"), label: N2("label colour 0-16") },
    required: ["comp", "frame", "comment"],
    argv: (a) => ["mark", s(a.comp), s(a.frame), s(a.comment), ...opt("--layer", a.layer), ...opt("--dur", a.duration), ...opt("--label", a.label)]
  },
  {
    name: "ae_health",
    title: "Project health",
    description: "Missing footage and fonts, expression errors, layers never visible or off screen, text crossing the frame edge (or a safe margin).",
    props: { comp: S("comp to check (default: the active comp)"), all: B("check every comp"), safe: N2("safe margin in % of each side for text") },
    readOnly: true,
    argv: (a) => ["health", ...a.comp ? [s(a.comp)] : [], ...flag("--all", a.all), ...opt("--safe", a.safe)]
  },
  {
    name: "ae_find",
    title: "Search the project",
    description: "Find text in item and layer names, text layers, expressions, footage paths, effects and marker comments.",
    props: { query: S("text to find (case-insensitive)"), scopes: S("comma list of name,text,expr,file,effect,marker (default all)"), comp: S("only this comp"), regex: B("query is a regular expression") },
    required: ["query"],
    readOnly: true,
    argv: (a) => ["find", s(a.query), ...opt("--in", a.scopes), ...opt("--comp", a.comp), ...flag("--regex", a.regex)]
  },
  {
    name: "ae_effects",
    title: "Search effects",
    description: "Installed effects matching all words (display name, matchName, category). AE.addEffect(layer, matchName) takes either name.",
    props: { query: S("words to match, e.g. 'blur'"), refresh: B("re-read the list from AE (after installing plugins)") },
    readOnly: true,
    argv: (a) => ["effects", ...s(a.query).split(/\s+/).filter(Boolean), ...flag("--refresh", a.refresh)]
  },
  {
    name: "ae_graph",
    title: "Motion graph",
    description: "Value and speed curves of an animated property as an image, plus per-segment numbers (peak speed and where it falls between keys, peak/avg as a measure of the easing).",
    props: {
      comp: S("comp name"),
      layer: S("layer name or index"),
      prop: S("property path: 'Transform/Position', 'Effects/Gaussian Blur/Blurriness', or an alias: pos, scale, rot, opacity"),
      from: N2("first frame (default: first key - 5)"),
      to: N2("last frame (default: last key + 5)"),
      step: N2("sample every N frames (default 0.5)")
    },
    required: ["comp", "layer", "prop"],
    readOnly: true,
    argv: (a) => ["graph", s(a.comp), s(a.layer), s(a.prop), ...opt("--from", a.from), ...opt("--to", a.to), ...opt("--step", a.step)],
    images: prefixed("GRAPH ")
  },
  {
    name: "ae_measure",
    title: "Measure an image",
    description: "Ink bounding box, centre and mean colour of a PNG (e.g. a snap); with a second image, how far and in which direction it is off.",
    props: { image: S("PNG path"), other: S("second PNG to compare with (scaled to the first)"), box: S("x,y,w,h: only this region"), bg: S("background colour #RRGGBB (default: alpha or the corner colour)") },
    required: ["image"],
    readOnly: true,
    argv: (a) => ["measure", s(a.image), ...a.other ? [s(a.other)] : [], ...opt("--box", a.box), ...opt("--bg", a.bg)]
  },
  {
    name: "ae_beats",
    title: "Detect beats",
    description: "Music accents (onsets) of an audio layer in the comp's frames, strongest = 1; optionally as markers on that layer.",
    props: {
      comp: S("comp name"),
      layer: S("the audio layer"),
      from: N2("first comp frame"),
      to: N2("last comp frame"),
      top: N2("keep only the N strongest"),
      min_gap: N2("frames between accents at least (default 3)"),
      mark: B("add a marker 'beat <strength>' at each accent on the layer (undoable)")
    },
    required: ["comp", "layer"],
    argv: (a) => ["beats", s(a.comp), "--layer", s(a.layer), ...opt("--from", a.from), ...opt("--to", a.to), ...opt("--top", a.top), ...opt("--min-gap", a.min_gap), ...flag("--mark", a.mark)]
  },
  {
    name: "ae_export",
    title: "Export a video",
    description: "Render a comp and encode it for a destination (presets: youtube-1080, youtube-4k, shorts, square, web, prores, prores-alpha, webm-alpha, gif). Default range: the work area. AE is busy until the render is done.",
    props: {
      comp: S("comp name"),
      preset: S("preset (default youtube-1080)"),
      out: S("output file (default ./<comp>_<preset>.<ext>)"),
      from: N2("first comp frame"),
      to: N2("last comp frame"),
      full: B("the whole comp instead of the work area"),
      fit: { type: "string", enum: ["pad", "crop"], description: "when the aspect differs: letterbox (default) or fill" },
      force: B("overwrite an existing file"),
      quick: B("take the frames with snap instead of the render queue: a fast preview, no audio"),
      res: { type: "string", enum: ["full", "half", "third", "quarter"], description: "with quick: render resolution (default full)" }
    },
    required: ["comp"],
    argv: (a) => [
      "export",
      s(a.comp),
      ...opt("--preset", a.preset),
      ...opt("--out", a.out),
      ...opt("--from", a.from),
      ...opt("--to", a.to),
      ...flag("--full", a.full),
      ...opt("--fit", a.fit),
      ...flag("--force", a.force),
      ...flag("--quick", a.quick),
      ...a.quick ? opt("--res", a.res) : []
    ]
  },
  {
    name: "ae_probe",
    title: "Probe a video",
    description: "Size, fps (flags variable frame rate), duration, frame count and audio of a video file.",
    props: { file: S("video file"), fps: N2("also the length in comp frames at this rate") },
    required: ["file"],
    readOnly: true,
    argv: (a) => ["probe", s(a.file), ...opt("--fps", a.fps)]
  },
  {
    name: "ae_frames",
    title: "Sample a video",
    description: "A contact sheet of evenly spaced frames from a video file (to pick clip times), returned as an image.",
    props: { file: S("video file"), n: N2("number of frames (default 12)"), from: N2("start, seconds"), to: N2("end, seconds") },
    required: ["file"],
    readOnly: true,
    argv: (a) => ["frames", s(a.file), ...opt("--n", a.n), ...opt("--from", a.from), ...opt("--to", a.to)],
    images: prefixed("SHEET ")
  },
  {
    name: "ae_save",
    title: "Save the project",
    description: "Save the open project with AE's own Save (not undoable). ONLY when the user explicitly asks. status: only report the path and unsaved changes.",
    props: { status: B("only report"), backup: B("first copy the .aep to Backups/") },
    destructive: true,
    argv: (a) => ["save", ...flag("--status", a.status), ...flag("--backup", a.backup)]
  },
  {
    name: "ae_doctor",
    title: "Check the setup",
    description: "Check node, ffmpeg, the AE scripting preference and the macOS Automation permission, and test the connection; prints the fix for each problem.",
    props: {},
    readOnly: true,
    argv: () => ["doctor"]
  }
];
var EXIT = { 1: "the script logged ERR", 2: "usage or lint error, nothing ran", 3: "AE is not running or did not answer (a modal dialog open in AE?)" };
function runCli(argv) {
  return new Promise((resolve) => {
    const child = spawn4(process.execPath, [path15.join(TOOLS, "dist", "ae.mjs"), ...argv], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => stdout += d);
    child.stderr.on("data", (d) => stderr += d);
    child.on("error", (e) => resolve({ code: 2, stdout, stderr: stderr + e.message }));
    child.on("close", (code) => resolve({ code: code ?? 2, stdout, stderr }));
  });
}
async function callTool(name, args) {
  const tool = TOOLS_LIST.find((t) => t.name === name);
  if (!tool) return { content: [{ type: "text", text: `unknown tool ${name}` }], isError: true };
  for (const r2 of tool.required ?? []) if (args[r2] === void 0 || args[r2] === "") return { content: [{ type: "text", text: `missing argument '${r2}'` }], isError: true };
  if (name === "ae_run" || name === "ae_check") {
    if (args.code === void 0 === !args.file) return { content: [{ type: "text", text: "give either code or file" }], isError: true };
  }
  const argv = tool.argv(args);
  if (!Array.isArray(argv)) return { content: [{ type: "text", text: argv.text }], isError: false };
  const r = await runCli(argv);
  const parts = [r.stdout.trimEnd(), r.stderr.trimEnd()].filter(Boolean);
  if (r.code) parts.push(`exit ${r.code}: ${EXIT[r.code] ?? "failed"}`);
  const content = [{ type: "text", text: parts.join("\n") || "ok" }];
  if (tool.images && r.code === 0) {
    const files = tool.images(r.stdout.split("\n").map((l) => l.trim()));
    for (const f of files.slice(0, MAX_IMAGES)) {
      try {
        if (statSync5(f).size > MAX_IMAGE) continue;
        content.push({ type: "image", data: readFileSync8(f).toString("base64"), mimeType: "image/png" });
      } catch {
      }
    }
  }
  return { content, isError: r.code !== 0 };
}
var INSTRUCTIONS = "Drives the Adobe After Effects running on the user's Mac. Read ae_docs once before writing a script (ExtendScript is ES3, and the AE.* library avoids the known AE traps). Look before you change: ae_selection, ae_tree, ae_dump, ae_snap. Edits go through ae_run, one undo step each. Frames are comp frames. Never save unless the user asks.";
function toolDefs() {
  return TOOLS_LIST.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: { type: "object", properties: t.props, ...t.required ? { required: t.required } : {} },
    annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false }
  }));
}
async function handle(msg, version2) {
  const reply = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (typeof msg !== "object" || msg === null || typeof msg.method !== "string") return msg && "id" in msg ? fail(-32600, "invalid request") : null;
  const isNote = msg.id === void 0;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "aectl", title: "After Effects (aectl)", version: version2 },
        instructions: INSTRUCTIONS
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: toolDefs() });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = msg.params?.arguments ?? {};
      return reply(await callTool(name, args));
    }
    default:
      return isNote ? null : fail(-32601, `method not found: ${msg.method}`);
  }
}
async function cmdMcp(argv) {
  if (argv.length) {
    err("usage: ae mcp   (an MCP server on stdin/stdout; configure it in your MCP client, see README)");
    return 2;
  }
  const dirs = (process.env.PATH ?? "").split(path15.delimiter);
  for (const d of ["/usr/local/bin", "/opt/homebrew/bin"]) if (!dirs.includes(d)) dirs.unshift(d);
  process.env.PATH = dirs.join(path15.delimiter);
  let version2 = "0";
  try {
    version2 = JSON.parse(readFileSync8(path15.join(TOOLS, "package.json"), "utf8")).version;
  } catch {
  }
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  let queue = Promise.resolve();
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
      return;
    }
    queue = queue.then(async () => {
      try {
        const res = await handle(msg, version2);
        if (res) send(res);
      } catch (e) {
        send({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } });
      }
    });
  });
  await new Promise((resolve) => rl.on("close", resolve));
  await queue;
  return 0;
}

// src/cli.ts
var USAGE3 = `ae - drive Adobe After Effects from the shell (macOS). See README.md next to this file.
  ae run script.jsx [--log file] [--ro|--undo] [--no-rollback] [--timeout s]   (a failed run is undone unless --no-rollback)
  ae run script.jsx --diff        also print what the script changed in the project
  ae run script.jsx --ab "Comp" --frames 0,60,120 [--res r] [--crop x,y,w,h]   before/after contact sheet
  ae eval 'js' [--ro] [--no-rollback] [--timeout s]    ae check script.jsx [more.jsx ...]
  ae sel                          the active comp, its playhead, the selected layers/properties/keys
  ae dump "Comp" [--depth N] [--layer name] [--at F] [--props] [--no-keys] [--max-keys N] [--raw-text]
  ae tree [--main "Comp"]         (default: the active comp)
  ae markers ["Comp"] [--all]     comp and layer markers with their comments
  ae mark "Comp" frame "comment" [--layer name] [--dur N] [--label N]
  ae health ["Comp"] [--all] [--safe %]   missing footage/fonts, expression errors, off-screen layers, text past the edge
  ae find "text" [--in name,text,expr,file,effect,marker] [--comp "Comp"] [--regex]
  ae effects [words...] [--refresh]   installed effects: display name, matchName, category
  ae snap "Comp" 8,44,90|10-100:10 [--out dir] [--prefix p] [--res full|half|third|quarter] [--crop x,y,w,h] [--sheet] [--cols N] [--width px]
  ae graph "Comp" "Layer" "Transform/Position" [--from F] [--to F] [--step F] [--out file.png]   value + speed curves
  ae sheet out.png a.png b.png ... [--cols N] [--width px]
  ae measure a.png [b.png] [--box x,y,w,h] [--bg #RRGGBB] [--threshold 24]   ink bounding box, centre, mean colour; b-a delta
  ae frames video.mp4 [--n 12] [--cols 4] [--width 480] [--from s] [--to s] [--out sheet.png]
  ae probe video.mp4 [--fps N]    (--fps: also the length in comp frames at N fps)
  ae beats "Comp" --layer "Music" [--from F] [--to F] [--top N] [--min-gap F] [--threshold 0.15] [--env] [--mark [--label N]]
  ae beats music.wav [--fps 25] [--offset F] [...]   accents (onsets) in comp frames; --env: loudness per frame
  ae export "Comp" [--preset youtube-1080] [--out file] [--full | --from F --to F] [--fit pad|crop] [--force] [--ame [--wait]]
  ae export "Comp" --quick [--res half] [...]   frames via snap instead of the render queue: fast previews, no audio
  ae export --list                (presets: youtube-1080, youtube-4k, shorts, square, web, prores, prores-alpha, webm-alpha, gif)
  ae save [--backup] [--status] [--as file.aep]
  ae doctor                       check node/ffmpeg/AE/permissions/prefs      ae selftest [--keep]
  ae completion zsh               zsh completion; add to ~/.zshrc:  eval "$(ae completion zsh)"
  ae hook                         Claude Code PostToolUse hook: lints a .jsx right after it is written
  ae mcp                          MCP server on stdin/stdout (Claude Desktop and other MCP clients)
Exit codes: 0 ok, 1 script logged ERR, 2 usage/syntax/lint error, 3 AE not running / timeout.
`;
var COMMANDS = {
  run: cmdRun,
  eval: cmdEval,
  check: cmdCheck,
  dump: cmdDump,
  tree: cmdTree,
  sel: cmdSel,
  markers: cmdMarkers,
  mark: cmdMark,
  health: cmdHealth,
  find: cmdFind,
  effects: cmdEffects,
  graph: cmdGraph,
  snap: cmdSnap,
  sheet: cmdSheet,
  measure: cmdMeasure,
  frames: cmdFrames,
  probe: cmdProbe,
  beats: cmdBeats,
  export: cmdExport,
  save: cmdSave,
  doctor: cmdDoctor,
  selftest: cmdSelftest,
  completion: cmdCompletion,
  hook: cmdHook,
  mcp: cmdMcp,
  _names: cmdNames
};
async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === void 0) {
    process.stdout.write(USAGE3);
    return 2;
  }
  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    process.stdout.write(USAGE3);
    return 0;
  }
  const fn = COMMANDS[cmd];
  if (!fn) {
    err(`ae: unknown command '${cmd}'`);
    process.stdout.write(USAGE3);
    return 2;
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    const lines = USAGE3.split("\n").filter((l) => new RegExp(`\\bae ${cmd}\\b`).test(l));
    process.stdout.write((lines.length ? lines : USAGE3.split("\n").slice(0, 1)).join("\n") + "\n");
    return 0;
  }
  try {
    return await fn(rest);
  } catch (e) {
    if (e instanceof Exit) {
      if (e.message) err(e.message);
      return e.code;
    }
    throw e;
  }
}
process.stdout.on("error", (e) => {
  if (e.code === "EPIPE") process.exit(0);
  throw e;
});
main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    err("ae: internal error: " + (e instanceof Error ? e.stack ?? e.message : String(e)));
    process.exitCode = 2;
  }
);
export {
  USAGE3 as USAGE,
  main
};
