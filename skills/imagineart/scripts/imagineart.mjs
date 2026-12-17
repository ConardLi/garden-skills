#!/usr/bin/env node
// ImagineArt API helper. Zero dependencies, Node >= 18 (global fetch).
// Docs: https://platform.imagine.art/docs
import { writeFile, mkdir } from "node:fs/promises";
import { basename, join } from "node:path";

const BASE = (process.env.IMAGINEART_BASE_URL || "https://api.imagine.art/v1").replace(/\/$/, "");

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
  if (!res.ok) throw new Error(`ImagineArt API ${res.status}: ${text.slice(0, 500)}`);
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
  walk(data.outputs ?? data.output ?? data.result ?? data.data?.outputs ?? []);
  return [...new Set(urls)];
}

async function poll(id, intervalMs = 3000, timeoutMs = 600000) {
  const start = Date.now();
  for (;;) {
    const data = await api(`/generations/${id}/status`);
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
    const payload = { model: args.model || "imagineart-2.0", prompt: args.prompt };
    if (args.aspectRatio) payload.aspect_ratio = args.aspectRatio;
    if (args.style) payload.style = args.style;
    if (args.imageUrl) payload.image_urls = String(args.imageUrl).split(",");
    await submit("image", payload, args);
  } else if (command === "frame") {
    // imagineart-frame-1.0: talking-avatar video from a portrait + audio.
    if (!args.imageUrl || !args.audioUrl) throw new Error("--image-url and --audio-url are required");
    const payload = {
      model: "imagineart-frame-1.0",
      image_url: args.imageUrl,
      audio_url: args.audioUrl,
      resolution: args.resolution || "720p",
    };
    if (args.prompt) payload.prompt = args.prompt;
    await submit("video", payload, args);
  } else if (command === "status") {
    if (!args.id) throw new Error("--id is required");
    console.log(JSON.stringify(await api(`/generations/${args.id}/status`), null, 2));
  } else {
    console.log(`Usage:
  node imagineart.mjs models [--type image|video]
  node imagineart.mjs image --prompt "..." [--model imagineart-2.0] [--aspect-ratio 16:9] [--out dir]
  node imagineart.mjs image --prompt "..." --model imagineart-2.0-edit --image-url https://... [--out dir]
  node imagineart.mjs frame --image-url https://... --audio-url https://... [--resolution 720p] [--out dir]
  node imagineart.mjs status --id <generation-id>`);
    process.exit(command ? 1 : 0);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
