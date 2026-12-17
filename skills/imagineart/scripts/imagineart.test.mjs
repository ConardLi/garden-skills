import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const run = promisify(execFile);
const script = join(dirname(fileURLToPath(import.meta.url)), "imagineart.mjs");
let server, base, lastBody, lastAuth;

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url.startsWith("/v1/models")) {
        res.end(JSON.stringify([{ id: "imagineart-2.0", type: "image" }]));
      } else if (req.url === "/v1/image/generate") {
        lastBody = JSON.parse(body);
        lastAuth = req.headers.authorization;
        res.statusCode = 202;
        res.end(JSON.stringify({ id: "gen-1", status: "pending" }));
      } else if (req.url === "/v1/generations/gen-1/status") {
        res.end(JSON.stringify({ id: "gen-1", status: "completed", outputs: [{ url: "https://example.com/a.png" }] }));
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => server.close());

const env = () => ({ ...process.env, IMAGINEART_BASE_URL: base, IMAGINE_API_KEY: "test-key" });

test("models lists the live catalog without a key", async () => {
  const { stdout } = await run("node", [script, "models"], {
    env: { ...process.env, IMAGINEART_BASE_URL: base },
  });
  assert.match(stdout, /imagineart-2\.0\timage/);
});

test("image submits, polls and prints output urls", async () => {
  const { stdout } = await run(
    "node",
    [script, "image", "--prompt", "a red panda", "--aspect-ratio", "16:9", "--poll-ms", "10"],
    { env: env() },
  );
  assert.equal(lastAuth, "Bearer test-key");
  assert.deepEqual(lastBody, { model: "imagineart-2.0", prompt: "a red panda", aspect_ratio: "16:9" });
  assert.match(stdout, /example\.com\/a\.png/);
});

test("image without a key fails clearly", async () => {
  const e = env();
  delete e.IMAGINE_API_KEY;
  await assert.rejects(run("node", [script, "image", "--prompt", "x"], { env: e }), /IMAGINE_API_KEY/);
});
