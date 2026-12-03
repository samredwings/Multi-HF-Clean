import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const [app, worker, build] = await Promise.all([
  readFile(resolve(root, "src/app.js"), "utf8"),
  readFile(resolve(root, "service-worker.js"), "utf8"),
  readFile(resolve(root, "scripts/build.mjs"), "utf8"),
]);
const coreMatch = worker.match(/const CORE = \[([\s\S]*?)\]\.map/);
assert.ok(coreMatch, "service worker must declare its core precache list");
const core = new Set([...coreMatch[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]));
const requiredMatch = build.match(/const required = \[([\s\S]*?)\];/);
assert.ok(requiredMatch, "build script must declare its required source files");
const required = new Set([...requiredMatch[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]));

test("every first-party app module is included in the offline precache and build checks", () => {
  const imports = [...app.matchAll(/from\s+["'](\.\/[^"']+)["']/g)].map((match) => match[1]);
  for (const relative of imports) {
    const path = `./${posix.normalize(`src/${relative.slice(2)}`)}`;
    assert.ok(core.has(path), `${path} must be in service-worker CORE`);
    assert.ok(required.has(path.slice(2)), `${path.slice(2)} must be validated by scripts/build.mjs`);
  }
});

test("app shell applies a restrictive script policy and provides a no-JavaScript fallback", async () => {
  const html = await readFile(resolve(root, "index.html"), "utf8");
  assert.match(html, /http-equiv="Content-Security-Policy"/i);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /object-src 'none'/);
  assert.match(html, /connect-src[^"]*https:\/\/huggingface\.co[^"]*https:\/\/\*\.hf\.space/);
  assert.match(html, /<noscript>/i);
});
