// Running ExtendScript in AE: build <WORK>/run/<name>.combined.jsx (lib + wrapper + user code), hand it to AE through
// osascript, wait for the log the script writes, print it, and wait for any PNGs it queued (saveFrameToPng is async).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { aeApp, DEBUG, LIB, RUN_TIMEOUT, SNAP_TIMEOUT, WORK } from "./env.ts";
import { prep } from "./lint.ts";
import { err, exists, jsstr, need, run, sleep } from "./util.ts";

/**
 * Seconds osascript waits for DoScriptFile. It runs alongside the log poll, which decides when the script is done
 * or too late, so this only needs to outlast the macOS Automation prompt of a first run from a new terminal: an
 * event that times out (-1712) leaves AE running the script.
 */
const EVENT_TIMEOUT = 100;

/**
 * Run a script file in AE: one osascript that checks AE is running (an Apple event to an app that is not running would
 * launch it) and hands it the file. Prints "true", or "false" when AE is not running. The check names the app in the
 * script text: `application <variable> is running` asks "Where is <app>?" in a dialog when no such app is installed,
 * the literal form just answers false. The event goes to a variable with DoScriptFile's raw code (from AE's sdef), so
 * compiling the script never looks the app up.
 */
function doScript(file: string): string[] {
  const lines = [
    "on run argv",
    `if application "${aeApp().replace(/["\\]/g, "\\$&")}" is running then`,
    `with timeout of ${EVENT_TIMEOUT} seconds`,
    "tell application (item 2 of argv) to «event miscfile» (item 1 of argv)",
    "end timeout",
    'return "true"',
    "end if",
    'return "false"',
    "end run",
  ];
  return [...lines.flatMap((l) => ["-e", l]), file, aeApp()];
}

export function aeRunning(): boolean {
  // the app name in the script text: as a variable, a name no app has opens a "Where is <app>?" dialog
  const r = run("osascript", ["-e", `application "${aeApp().replace(/["\\]/g, "\\$&")}" is running`]);
  return r.stdout.trim() === "true";
}

/** A complete PNG: non-empty and ends with the IEND chunk. */
export function pngDone(p: string): boolean {
  let fd = -1;
  try {
    const size = statSync(p).size;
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

/** Wait until every PNG is complete. Returns 0, or 3 on timeout (after listing the missing files). */
export async function waitPngs(timeoutSec: number, paths: string[]): Promise<number> {
  if (!paths.length) return 0;
  const start = Date.now();
  let first = -1;
  for (;;) {
    const missing = paths.filter((p) => !pngDone(p));
    if (first < 0) first = missing.length;
    if (!missing.length) {
      if (DEBUG) err(`ae: PNGs: ${first} of ${paths.length} missing at first check, all ready after ${Math.floor((Date.now() - start) / 1000)}s`);
      return 0;
    }
    if (Date.now() - start >= timeoutSec * 1000) {
      err(`ae: timeout: ${missing.length} of ${paths.length} PNG(s) still missing after ${+timeoutSec.toFixed(1)}s:`);
      for (const p of missing) err("  " + p);
      return 3;
    }
    await sleep(50); // cheap: a stat and an 8-byte read per missing file; AE writes a snap in tens of ms
  }
}

/**
 * A script this process stopped waiting for while AE was still running it. AE refuses a second script while one runs
 * (with a modal "Attempt was made to run a second script" warning), so the next run waits for this one first.
 */
const PENDING = path.join(WORK, "run", "pending.json");
interface Pending {
  log: string; // the run log it will write when it ends
  pid: string; // AE's process id then: another one means AE was restarted and the script is gone
  script: string;
  since: number;
}

function aePid(): string {
  return run("pgrep", ["-x", "After Effects"]).stdout.trim().split("\n")[0] ?? "";
}

/** Wait (until `deadline`) for a script left running by an earlier run. Returns 0, or 3 when it is still running. */
async function waitPending(deadline: number): Promise<number> {
  let p: Pending;
  try {
    p = JSON.parse(readFileSync(PENDING, "utf8"));
  } catch {
    return 0;
  }
  let warned = false;
  for (;;) {
    if (exists(p.log) || aePid() !== p.pid) {
      rmSync(PENDING, { force: true });
      return 0;
    }
    if (Date.now() >= deadline) {
      err(`ae: AE is still running an earlier script (${p.script}, started ${Math.round((Date.now() - p.since) / 1000)}s ago); AE runs one script at a time. Try again when it is done.`);
      return 3;
    }
    if (!warned) {
      err(`ae: waiting for an earlier script to finish in AE (${p.script})...`);
      warned = true;
    }
    await sleep(200);
  }
}

export interface RunOptions {
  undo: boolean;
  label: string;
  quiet?: boolean; // print the log only when it has an ERR line (to stderr)
  timeout?: number; // seconds to wait for the log
  snapTimeout?: number; // seconds to wait for queued PNGs
  internal?: boolean; // generated by the CLI itself: no lint warnings
  rollback?: boolean; // undo the step right away when the script fails
  exprCheck?: boolean; // afterwards, WARN about expression errors in the comps the script looked up (mutating runs)
  diff?: { before: string; after: string }; // write project snapshots before and after the script (ae run --diff)
  deadline?: number; // Date.now() value both waits must end by (a multi-step command with one --timeout)
}

/**
 * Run a user .jsx in AE. Returns the exit code: 0 ok, 1 an ERR line was logged, 2 lint/syntax error (not run),
 * 3 AE not running / osascript failed / timeout.
 */
export async function runJsx(user: string, log: string, o: RunOptions): Promise<number> {
  need("osascript");
  if (!exists(LIB)) {
    err(`ae: lib.jsx not found next to ae (${LIB})`);
    return 2;
  }
  mkdirSync(path.join(WORK, "run"), { recursive: true });
  const base = path.basename(user).replace(/\.jsx$/, "");
  const prepped = path.join(WORK, "run", base + ".prep.jsx");
  const combined = path.join(WORK, "run", base + ".combined.jsx");
  if (!prep(user, prepped, LIB, !o.internal)) {
    err(`ae: ${user} failed the syntax/lint check; not run`);
    return 2;
  }
  // AE writes this run's log under a name of its own: a script that timed out earlier may still write its log late,
  // and must not be taken for this one's. It becomes `log` once it is complete.
  const runLog = `${log}.${randomBytes(4).toString("hex")}`;
  const timeout = Math.min(o.timeout ?? RUN_TIMEOUT, o.deadline === undefined ? Infinity : Math.max(0.1, (o.deadline - Date.now()) / 1000));
  const start = Date.now(); // the timeout counts from here, whatever osascript or an earlier script is doing
  const pending = await waitPending(start + timeout * 1000);
  if (pending) return pending;
  const lib = readFileSync(LIB, "utf8");
  const offset = (lib.match(/\n/g)?.length ?? 0) + 1; // combined-file line where the user's line 1 lands
  if (o.diff) for (const f of [o.diff.before, o.diff.after]) rmSync(f, { force: true });
  // everything before the user's code stays on one line: `offset` maps AE's line numbers back to the user's file
  const before = o.diff ? `AE._snapshotTo(${jsstr(o.diff.before)});` : "";
  const after = (o.exprCheck ? "AE._checkExprs();" : "") + (o.diff ? `AE._snapshotTo(${jsstr(o.diff.after)});` : "");
  writeFileSync(
    combined,
    "try{" +
      lib +
      `AE._begin(${jsstr(runLog)}, ${jsstr(user)}, ${offset}, ${jsstr(WORK)}, ${o.rollback === true});${before}AE.run(${jsstr(o.label)}, function (log) {\n` +
      readFileSync(prepped, "utf8") +
      `\n}, {undo: ${o.undo}, silent: true});\n${after}AE._end();\n` +
      `}catch(__e){var __f=new File(${jsstr(runLog)});__f.encoding="UTF-8";__f.lineFeed="Unix";__f.open("w");__f.write("ERR fatal (lib/wrapper): "+__e.message+" line "+__e.line+"\\n");__f.close();}\n`,
  );
  mkdirSync(path.dirname(log), { recursive: true });
  rmSync(log, { force: true });
  // osascript returns when the script ends, when AE is not running ("false"), or when its event times out (-1712)
  // while AE carries on. It runs in the background: the log says when the script is done, and the timeout counts
  // from `start` whatever osascript is doing.
  const osa = spawn("osascript", doScript(combined), { stdio: ["ignore", "pipe", "pipe"] });
  let osaOut = "";
  let osaErr = "";
  let osaStatus: number | null = null;
  osa.stdout.on("data", (d) => (osaOut += d));
  osa.stderr.on("data", (d) => (osaErr += d));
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
        // a normal return means the script has ended, log written; none soon after means AE did not run it
        if (osaStatus === 0 && osaDone && Date.now() - osaDone > 2000) {
          err(`ae: AE did not run the script: another script was still running in AE (click OK in its warning dialog). Not run: ${user}`);
          return 3;
        }
      }
      const waited = (Date.now() - start) / 1000;
      if (waited >= timeout) {
        // AE may still be running it: the next run waits for it instead of having AE refuse a second script
        writeFileSync(PENDING, JSON.stringify({ log: runLog, pid: aePid(), script: user, since: start } satisfies Pending));
        err(`ae: no log after ${+timeout.toFixed(1)}s (${runLog}). AE busy, a modal dialog open in AE, or a macOS prompt to let this terminal control AE? combined script: ${combined}`);
        return 3;
      }
      if (!warned && waited >= 10) {
        err("ae: waiting for AE...");
        warned = true;
      }
      await sleep(osaStatus === null ? 20 : 200); // osascript usually returns with the log already written
    }
  } finally {
    if (osaStatus === null) {
      // let it go, but do not kill it: on a timeout it may not have handed AE the script yet, and killing it would
      // make whether the script still runs a matter of luck. Its pipes must not keep this process alive.
      osa.stdout.destroy();
      osa.stderr.destroy();
      osa.unref();
    }
  }
  renameSync(runLog, log);
  const text = readFileSync(log, "utf8");
  const lines = text.split("\n");
  const failed = lines.some((l) => l.startsWith("ERR"));
  if (o.quiet) {
    if (failed) process.stderr.write(text);
  } else {
    process.stdout.write(text);
  }
  const pngs = lines.filter((l) => l.startsWith("PNG ")).map((l) => l.slice(4));
  if (pngs.length) {
    const left = o.deadline === undefined ? Infinity : Math.max(0.1, (o.deadline - Date.now()) / 1000);
    const code = await waitPngs(Math.min(o.snapTimeout ?? SNAP_TIMEOUT, left), pngs);
    if (code) return code;
    if (!o.quiet) err(`ae: ${pngs.length} PNG(s) ready`);
  }
  return failed ? 1 : 0;
}

/** Write a generated script to <WORK>/<dir>/<name>.jsx and run it; the log goes next to it. */
export async function runSnippet(dir: string, name: string, code: string, o: RunOptions): Promise<{ code: number; log: string }> {
  const d = path.join(WORK, dir);
  mkdirSync(d, { recursive: true });
  const f = path.join(d, name + ".jsx");
  const log = path.join(d, name + ".log");
  writeFileSync(f, code);
  return { code: await runJsx(f, log, { internal: true, ...o }), log };
}

export function readLog(log: string): string {
  try {
    return readFileSync(log, "utf8");
  } catch {
    return "";
  }
}
