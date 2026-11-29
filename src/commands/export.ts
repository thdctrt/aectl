// ae export: render a comp in AE (or hand it to Media Encoder) and encode it for a destination preset.
//   AE renders a master (ProRes 422 HQ / Lossless, with alpha for alpha presets) into the work dir, then ffmpeg
//   encodes that master into the preset. With --ame, Media Encoder encodes with AE's H.264 template instead.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs, str } from "../args.ts";
import { SNAP_TIMEOUT, WORK } from "../env.ts";
import { probeVideo, rate } from "../media.ts";
import { aspectMismatch, ffmpegArgs, findPreset, listPresets, presetNames, type Fit, type Preset } from "../presets.ts";
import { readLog, runSnippet } from "../runner.ts";
import { abspath, die, err, exists, isFile, jsstr, need, out, run, sleep } from "../util.ts";

const USAGE =
  'usage: ae export "Comp" [--preset youtube-1080] [--out file] [--full | --from F --to F] [--fit pad|crop] [--force] ' +
  "[--keep-intermediate] [--timeout s] [--quick [--res full|half|third|quarter]] [--ame [--wait]]   (presets: ae export --list)";
const RENDER_TIMEOUT = 3600; // render() blocks AE until the file is written; the log only appears afterwards

export async function cmdExport(argv: string[]): Promise<number> {
  const p = parseArgs(argv, "export", ["--preset", "--out", "--from", "--to", "--fit", "--timeout", "--res"], ["--full", "--force", "--keep-intermediate", "--ame", "--wait", "--list", "--quick"]);
  if (p.opts["--list"]) {
    out(listPresets());
    return 0;
  }
  if (p.pos.length !== 1) die(USAGE);
  const comp = p.pos[0];
  const presetName = str(p, "--preset", "youtube-1080");
  const preset = findPreset(presetName) ?? die(`unknown preset '${presetName}'; one of: ${presetNames().join(", ")}`);
  const fit = str(p, "--fit", "pad");
  if (fit !== "pad" && fit !== "crop") die("--fit must be pad or crop");
  const from = frameOpt(p.opts["--from"], "--from");
  const to = frameOpt(p.opts["--to"], "--to");
  if (p.opts["--full"] && (from !== undefined || to !== undefined)) die("--full and --from/--to exclude each other");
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
  const master = path.join(WORK, "export", `${safe}_${preset.name}_master.mov`);
  let rendered: string | number;
  if (p.opts["--quick"]) {
    err(`ae: snapping '${comp}' frame by frame (quick: no render queue, no audio)...`);
    rendered = await snapMaster(comp, master, span, res, p.opts["--timeout"] ? timeout : undefined);
  } else {
    err(`ae: rendering '${comp}' in After Effects (AE is busy until the render finishes)...`);
    rendered = await renderInAe(comp, master, { kind: preset.alpha ? "alpha" : "master", ...span }, timeout);
  }
  if (typeof rendered === "number") return rendered;

  err(`ae: encoding ${preset.name}...`);
  const code = encode(preset, rendered, target, fit as Fit, true);
  if (p.opts["--keep-intermediate"]) err(`ae: master kept: ${rendered}`);
  else rmSync(rendered, { force: true });
  if (code) return code;
  out("EXPORT " + target);
  out(describe(target));
  return 0;
}

function frameOpt(v: string | true | undefined, name: string): number | undefined {
  if (typeof v !== "string") return undefined;
  if (!/^\d+$/.test(v)) die(`${name} must be a comp frame number, got '${v}'`);
  return parseInt(v, 10);
}

interface RenderOpts {
  kind: "master" | "alpha" | "h264";
  full: boolean;
  from?: number;
  to?: number;
  ame?: boolean;
}

/** ES3 object literal for AE.render's options. */
function renderOptsJs(o: RenderOpts): string {
  const parts = [`kind: ${jsstr(o.kind)}`];
  if (o.full) parts.push("full: true");
  if (o.from !== undefined) parts.push(`from: ${o.from}`);
  if (o.to !== undefined) parts.push(`to: ${o.to}`);
  if (o.ame) parts.push("ame: true");
  return "{" + parts.join(", ") + "}";
}

/** Run AE.render; returns the written file (RENDERED/AME line of the log) or an exit code. */
async function renderInAe(comp: string, file: string, o: RenderOpts, timeout: number): Promise<string | number> {
  const code = `AE.render(AE.comp(${jsstr(comp)}), ${jsstr(file)}, ${renderOptsJs(o)});\n`;
  // one undo step: adding and removing the render queue item leaves the project as it was
  const r = await runSnippet("export", "render", code, { undo: true, label: "ae export", quiet: true, timeout });
  if (r.code) return r.code;
  const log = readLog(r.log).split("\n");
  const template = log.find((l) => l.startsWith("TEMPLATE "));
  if (template) err(`ae: AE output module: ${template.slice(9)}`);
  const done = log.find((l) => l.startsWith(o.ame ? "AME " : "RENDERED "));
  const written = done ? done.slice(done.indexOf(" ") + 1) : "";
  if (!written || (!o.ame && !isFile(written))) {
    err(`ae: AE did not report a rendered file (log: ${r.log})`);
    return 1;
  }
  return written;
}

/** Frames per AE call in --quick: bounds the PNGs on disk at once, and AE answers between chunks. */
const QUICK_CHUNK = 250;

/** ffmpeg frame rate for a comp's: "30000/1001" for 29.97 and friends (a decimal one ends up as 982057/32768). */
export function fpsArg(fps: number): string {
  const ntsc = Math.round(fps * 1.001);
  if (Math.abs(fps - ntsc / 1.001) < 1e-4 && Math.abs(fps - ntsc) > 1e-3) return `${ntsc * 1000}/1001`;
  if (Math.abs(fps - Math.round(fps)) < 1e-6) return String(Math.round(fps));
  return String(fps);
}

/**
 * The quick master: every frame of the span through saveFrameToPng (what `ae snap` uses: no render queue), in chunks
 * of QUICK_CHUNK frames piped into one ffmpeg that writes a PNG-in-MOV file with alpha at the comp's frame rate. Each
 * chunk's PNGs are deleted once ffmpeg has them, so any length fits on disk. No audio.
 */
async function snapMaster(comp: string, file: string, span: { full: boolean; from?: number; to?: number }, res: string, timeout?: number): Promise<string | number> {
  const dir = path.join(WORK, "export", "quick");
  mkdirSync(dir, { recursive: true });
  const clean = () => {
    for (const f of readdirSync(dir)) if (/^q_f\d+\.png$/.test(f)) rmSync(path.join(dir, f), { force: true });
  };
  clean();
  const rangeOpts = [span.full ? "full: true" : "", span.from !== undefined ? `from: ${span.from}` : "", span.to !== undefined ? `to: ${span.to}` : ""].filter(Boolean).join(", ");
  const head = `var c = AE.comp(${jsstr(comp)}), r = AE.frameRange(c, {${rangeOpts}});\nlog("RANGE " + r[0] + " " + r[1] + " " + c.frameRate);\n`;
  // --timeout bounds the whole export (the log waits and the PNG waits); without it, each step gets the usual timeouts
  const deadline = timeout === undefined ? Infinity : Date.now() + timeout * 1000;
  const left = () => Math.max(1, (deadline - Date.now()) / 1000);
  const r0 = await runSnippet("export", "quick", head, { undo: false, label: "ae export", quiet: true, timeout: timeout === undefined ? undefined : left() });
  if (r0.code) return r0.code;
  const [a, b, fps] = (readLog(r0.log).split("\n").find((l) => l.startsWith("RANGE ")) ?? "").slice(6).split(" ").map(Number);
  if (!(fps > 0) || !(b >= a)) {
    err(`ae: could not read the frame range (log: ${r0.log})`);
    return 1;
  }

  const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "png", "-framerate", fpsArg(fps), "-i", "-", "-c:v", "png", "-pix_fmt", "rgba", file], { stdio: ["pipe", "ignore", "inherit"] });
  let exited = false;
  const finished = new Promise<number>((resolve) => {
    ff.on("error", () => resolve(-1));
    ff.on("close", (code) => resolve(code ?? -1));
  }).then((code) => {
    exited = true;
    return code;
  });
  ff.stdin.on("error", () => {}); // ffmpeg quit early: its exit status reports it
  const stop = async () => {
    ff.kill("SIGKILL"); // before closing its input, or it reports an empty file
    ff.stdin.destroy();
    await finished;
    try {
      rmSync(file, { force: true });
      clean();
    } catch {
      // cleaning up must not hide why the export stopped
    }
  };
  let n = 0;
  try {
    for (let from = a; from <= b; from += QUICK_CHUNK) {
      const to = Math.min(b, from + QUICK_CHUNK - 1);
      if (exited) break; // ffmpeg gave up (bad output path, full disk): reported below, without snapping the rest
      if (Date.now() >= deadline) {
        err(`ae: timeout: ${n} of ${b - a + 1} frames after ${timeout}s`);
        await stop();
        return 3;
      }
      const code = `var fr = [];\nfor (var f = ${from}; f <= ${to}; f++) { fr.push(f); }\nAE.snap(${jsstr(comp)}, fr, ${jsstr(dir)}, "q", ${jsstr(res)});\n`;
      const r = await runSnippet("export", "quick", code, { undo: false, label: "ae export", quiet: true, ...(timeout === undefined ? { snapTimeout: Math.max(SNAP_TIMEOUT, 600) } : { timeout: left(), snapTimeout: left() }) });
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
        if (!ff.stdin.write(readFileSync(png))) await Promise.race([once(ff.stdin, "drain").catch(() => {}), finished]);
        rmSync(png, { force: true });
      }
      if (exited) break;
      n += pngs.length;
      if (b - a + 1 > QUICK_CHUNK) err(`ae: ${n} of ${b - a + 1} frames`);
    }
  } catch (e) {
    await stop(); // a live ffmpeg waiting on its input would keep the process from exiting
    throw e;
  }
  if (exited && n < b - a + 1) {
    err(`ae: ffmpeg stopped after ${n} of ${b - a + 1} frames`);
    await stop();
    return 1;
  }
  ff.stdin.end();
  if ((await finished) !== 0 || !isFile(file)) {
    err(`ae: ffmpeg could not join the ${n} frames`);
    await stop();
    return 1;
  }
  err(`ae: ${n} frames at ${+fps.toFixed(3)} fps`);
  return file;
}

/** ffmpeg: master -> preset file. Returns 0, or 1 when ffmpeg fails. */
export function encode(preset: Preset, input: string, output: string, fit: Fit, stats = false): number {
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

/** One line for the agent to check the result: size, fps, length, codec, alpha, audio. */
export function describe(file: string): string {
  const v = probeVideo(file);
  const fps = rate(v.avgFrameRate);
  // VP9 keeps alpha in a side stream: the pixel format says yuv420p, the alpha_mode tag says alpha
  const vp9Alpha = v.alphaMode === "1";
  const alpha = /^(yuva|rgba|argb|bgra|abgr|gbrap|ya)/.test(v.pixFmt) || v.pixFmt === "pal8" || vp9Alpha;
  const dur = Number(v.duration);
  return (
    `${v.width}x${v.height} ${isNaN(fps) ? "?" : +fps.toFixed(3)}fps ${isNaN(dur) ? "?" : dur.toFixed(2)}s ${v.codec} ${v.pixFmt}` +
    `${alpha ? " (alpha)" : ""} audio=${v.audio ? "yes" : "no"} size=${(statSync(file).size / 1048576).toFixed(1)}MB`
  );
}

function ameInstalled(): boolean {
  try {
    return readdirSync("/Applications").some((d) => d.startsWith("Adobe Media Encoder"));
  } catch {
    return false;
  }
}

async function exportWithAme(comp: string, preset: Preset, target: string, span: { full: boolean; from?: number; to?: number }, timeout: number, wait: boolean): Promise<number> {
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
  while (Date.now() - start < timeout * 1000) {
    await sleep(1000);
    if (!isFile(written)) continue;
    const size = statSync(written).size;
    if (size > 0 && size === lastSize) {
      if (!stableSince) stableSince = Date.now();
      // done when the size stopped changing and the file is readable (an MP4 is only readable once finished)
      if (Date.now() - stableSince >= 5000 && Number(probeVideo(written).duration) > 0) {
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
