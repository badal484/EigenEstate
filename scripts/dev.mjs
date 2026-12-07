#!/usr/bin/env node
/**
 * `pnpm dev`: the API, worker and web app (`pnpm dev:app`) plus the Python voice agent
 * (`pnpm voice:dev`), so calls always have someone to speak.
 *
 * The voice agent starts only when it can work: `uv` is installed and LIVEKIT_URL is set (in the
 * environment or .env). With a local LiveKit server (localhost), that server must be running
 * (`pnpm voice:livekit`). Otherwise one line says why and the app starts without it.
 * Set VOICE_AGENT=0 to leave it out. Its output is prefixed with "[voice]". If it stops, the app
 * keeps running; Ctrl+C stops everything.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shell = process.platform === "win32";

/** Only the names we need from .env; values are never printed. */
function envValue(name) {
  if (process.env[name]) return process.env[name];
  const file = path.join(root, ".env");
  if (!existsSync(file)) return "";
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line
    ? line
        .slice(name.length + 1)
        .trim()
        .replace(/^["']|["']$/g, "")
    : "";
}

function portOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 1000 });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => (socket.destroy(), resolve(false)));
  });
}

/** Why the voice agent cannot start, or null when it can. */
async function voiceBlocker() {
  if (process.env.VOICE_AGENT === "0") return "VOICE_AGENT=0";
  if (spawnSync("uv", ["--version"], { shell, stdio: "ignore" }).status !== 0) {
    return "uv is not installed (see apps/voice-agent/README.md)";
  }
  const url = envValue("LIVEKIT_URL");
  if (!url) return "LIVEKIT_URL is not set in .env";
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return "LIVEKIT_URL is not a valid address";
  }
  if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
    const port = Number(parsed.port || 7880);
    if (!(await portOpen(parsed.hostname.replace(/^\[|\]$/g, ""), port))) {
      return `the local LiveKit server is not running (start it with: pnpm voice:livekit)`;
    }
  }
  return null;
}

const children = [];
function run(args, prefix) {
  const child = spawn("pnpm", args, {
    cwd: root,
    shell,
    stdio: prefix ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (prefix) {
    for (const [from, to] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ]) {
      let rest = "";
      from.setEncoding("utf8");
      from.on("data", (chunk) => {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) to.write(`${prefix} ${line}\n`);
      });
      from.on("end", () => rest && to.write(`${prefix} ${rest}\n`));
    }
  }
  children.push(child);
  return child;
}

let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 3000).unref();
}
process.on("SIGINT", () => stopAll(130));
process.on("SIGTERM", () => stopAll(143));

const app = run(["dev:app"]);
app.on("exit", (code) => stopAll(code ?? 0));

const blocker = await voiceBlocker();
if (blocker) {
  console.log(`[voice] not started: ${blocker}. Calls will have no voice until it runs.`);
} else {
  const voice = run(["voice:dev"], "[voice]");
  voice.on("exit", (code) => {
    if (!stopping) {
      console.log(
        `[voice] stopped (exit ${code}). Calls will have no voice; restart with: pnpm voice:dev`,
      );
    }
  });
}
