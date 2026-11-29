import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("startQueue reuses its active scheduler promise instead of starting a second loop", async () => {
  const source = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const start = source.indexOf("function startQueue() {");
  assert.notEqual(start, -1, "startQueue must exist");
  const end = source.indexOf("\n}\n", start);
  assert.notEqual(end, -1, "startQueue must have a complete function body");
  const body = source.slice(start, end);
  assert.match(body, /if \(queuePaused\) queuePaused = false;/);
  assert.match(body, /if \(schedulerPromise\) return schedulerPromise;/);
  assert.match(body, /schedulerPromise = schedulerLoop\(\)\.finally\(/);
});

test("numeric dropdown defaults compare against option values without losing their type", async () => {
  const source = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(source, /String\(current \?\? ""\) === String\(choice\.value\)/);
});
