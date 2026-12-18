#!/usr/bin/env node
// ImagineArt API helper. Zero dependencies, Node >= 18 (global fetch).
// Docs: https://platform.imagine.art/docs
import { writeFile, mkdir } from "node:fs/promises";
import { basename, join } from "node:path";

// The key only ever goes to the real API host. A loopback override is
// allowed so the tests can run against a local mock server.
function resolveBase() {
  const raw = (process.env.IMAGINEART_BASE_URL || "https://api.imagine.art/v1").replace(/\/+$/, "");
  let url;
  try { url = new URL(raw); } catch { throw new Error(`IMAGINEART_BASE_URL is not a URL: ${raw}`); }
  const loopback = ["127.0.0.1", "localhost", "::1"].includes(url.hostname);
  if (!((url.protocol === "https:" && url.hostname === "api.imagine.art") || loopback)) {
    throw new Error("IMAGINEART_BASE_URL must be https://api.imagine.art/v1");
  }
  return raw;
}
const BASE = resolveBase();

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      out[key] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    } else out._.push(a);
  }
  return out;
}

async function api(path, { method = "GET", body, auth = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    if (!process.env.IMAGINE_API_KEY) {
      throw new Error("IMAGINE_API_KEY is not set. Get a key at https://platform.imagine.art");
    }
    headers.Authorization = `Bearer ${process.env.IMAGINE_API_KEY}`;
  }
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`ImagineArt API ${res.status}: ${text.slice(0, 500)}`);
    err.status = res.status;
    err.retryAfter = Number(res.headers.get("retry-after"));
    throw err;
  }
  return data;
}

function generationId(data) {
  return data.id || data.generation_id || data.data?.id || data.data?.generation_id;
}

function outputUrls(data) {
  const urls = [];
  const walk = (v) => {
    if (typeof v === "string" && /^https?:\/\//.test(v)) urls.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  // Completed generations carry signed URLs in data.images / data.videos.
  const gen = data.data ?? data;
  walk([gen.images, gen.videos, gen.outputs].filter(Boolean));
  return [...new Set(urls)];
}

async function poll(id, intervalMs = 3000, timeoutMs = 600000) {
  const start = Date.now();
  for (;;) {
    let data;
    try {
      data = await api(`/generations/${id}/status`);
    } catch (err) {
      // Wait out a rate limit instead of failing: resubmitting would
      // charge for a second generation.
      if (err.status !== 429) throw err;
      const wait = Math.min(err.retryAfter > 0 ? err.retryAfter * 1000 : intervalMs, 60000);
      if (Date.now() - start + wait > timeoutMs) throw new Error(`Timed out waiting for generation ${id}`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    const status = String(data.status || data.data?.status || "").toLowerCase();
    if (["completed", "complete", "succeeded", "success", "done"].includes(status)) return data;
    if (["failed", "error", "cancelled", "canceled"].includes(status)) {
      throw new Error(`Generation ${id} ${status}: ${JSON.stringify(data).slice(0, 500)}`);
    }
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for generation ${id}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

async function submit(kind, payload, args) {
  const created = await api(`/${kind}/generate`, { method: "POST", body: payload });
  const id = generationId(created);
  if (!id) throw new Error(`No generation id in response: ${JSON.stringify(created).slice(0, 500)}`);
  console.error(`generation ${id} submitted, polling...`);
  const done = await poll(id, Number(args.pollMs || 3000));
  const urls = outputUrls(done);
  if (args.out && urls.length) {
    await mkdir(args.out, { recursive: true });
    for (const [i, url] of urls.entries()) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`);
      const name = basename(new URL(url).pathname) || `output-${i}`;
      const file = join(args.out, name.includes(".") ? name : `${name}-${i}`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      console.error(`saved ${file}`);
    }
  }
  console.log(JSON.stringify({ id, urls }, null, 2));
}

const args = parseArgs(process.argv.slice(2));
const [command] = args._;

try {
  if (command === "models") {
    const data = await api("/models?limit=100", { auth: false });
    const models = Array.isArray(data) ? data : data.data || [];
    for (const m of models) {
      if (!args.type || m.type === args.type) console.log(`${m.id}\t${m.type}`);
    }
  } else if (command === "image") {
    if (!args.prompt) throw new Error("--prompt is required");
    const model = args.model || "imagineart-2.0";
    if (args.style && !["imagineart-1.5", "imagineart-1.5-pro"].includes(model)) {
      throw new Error(`--style only works with imagineart-1.5 and imagineart-1.5-pro, not ${model}`);
    }
    if (args.imageUrl && ["imagineart-2.0", "imagineart-1.5", "imagineart-1.5-pro", "z-image-turbo"].includes(model)) {
      throw new Error(`${model} does not accept input images; use an edit model such as imagineart-2.0-edit`);
    }
    const input = { prompt: args.prompt };
    if (args.aspectRatio) input.aspect_ratio = args.aspectRatio;
    if (args.style) input.style = args.style;
    if (args.imageUrl) input.image_urls = String(args.imageUrl).split(",");
    await submit("image", { model, input }, args);
  } else if (command === "frame") {
    // imagineart-frame-1.0: talking-avatar video from a portrait + audio.
    if (!args.imageUrl || !args.audioUrl) throw new Error("--image-url and --audio-url are required");
    const input = {
      image_url: args.imageUrl,
      audio_url: args.audioUrl,
      resolution: args.resolution || "720p",
    };
    if (args.prompt) input.prompt = args.prompt;
    await submit("video", { model: "imagineart-frame-1.0", input }, args);
  } else if (command === "enhance") {
    if (!args.imageUrl) throw new Error("--image-url is required");
    const scale = String(args.scale || "2");
    if (!["2", "4", "8", "16"].includes(scale)) throw new Error("--scale must be 2, 4, 8 or 16");
    await submit("image", {
      model: "imagineart-image-enhance",
      input: { image_url: args.imageUrl, scale },
    }, args);
  } else if (command === "status") {
    if (!args.id) throw new Error("--id is required");
    console.log(JSON.stringify(await api(`/generations/${args.id}/status`), null, 2));
  } else {
    console.log(`Usage:
  node imagineart.mjs models [--type image|video]
  node imagineart.mjs image --prompt "..." [--model imagineart-2.0] [--aspect-ratio 16:9] [--out dir]
  node imagineart.mjs image --prompt "..." --model imagineart-2.0-edit --image-url https://... [--out dir]
  node imagineart.mjs frame --image-url https://... --audio-url https://... [--resolution 720p] [--out dir]
  node imagineart.mjs enhance --image-url https://... [--scale 2|4|8|16] [--out dir]
  node imagineart.mjs status --id <generation-id>`);
    process.exit(command ? 1 : 0);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
