import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyFailure, configUrlCandidates, deriveProtocol, FAILURE, isRetryable, scoreEndpoint,
  coerceChoiceValue, defaultValueFor, normalizeOutputs, parseSpaceConfig, readGradioStream, retryDelay, taskFromEndpoints,
} from "../src/lib/protocol.js";
import {
  gradio3Config, gradio4Config, gradio5Config, gradio5NoPrefixConfig, unknownVersionConfig,
} from "./fixtures.js";

const streamOf = (text) => new Response(text);

test("Gradio 3 config resolves to the synchronous /run/{api_name} contract", () => {
  const parsed = parseSpaceConfig(gradio3Config);
  const protocol = deriveProtocol({ config: gradio3Config, configPath: "/config" });
  assert.equal(protocol.base, "");
  assert.equal(protocol.mode, "predict");
  assert.equal(protocol.callPath, "/run");
  assert.equal(protocol.verified, true);
  // Layout components are never offered as inputs.
  assert.deepEqual(parsed.endpoints[0].fields.map((f) => f.key), ["c1", "c2", "c4"]);
  assert.equal(parsed.endpoints.length, 1, "load_example is not a runnable endpoint");
  assert.equal(taskFromEndpoints(parsed.endpoints), "image");
});

test("Gradio 4 config resolves to the queue mode on the declared prefix", () => {
  const protocol = deriveProtocol({ config: gradio4Config, configPath: "/config" });
  assert.equal(protocol.base, "/gradio_api");
  assert.equal(protocol.mode, "queue");
  assert.equal(protocol.callPath, "/gradio_api/call");
  const parsed = parseSpaceConfig(gradio4Config);
  assert.equal(parsed.endpoints[0].apiName, "generate");
  assert.deepEqual(parsed.endpoints[0].fields[1].choices.map((c) => c.value), ["fast", "quality"]);
});

test("numeric Gradio dropdown choices retain numeric types through defaults and form values", () => {
  const parsed = parseSpaceConfig({
    version: "5.0.0",
    components: [
      { id: 1, type: "dropdown", props: { label: "Resolution", choices: [["1K (1024² area)", 1024], ["1.5K (1536² area)", 1536], ["2K (2048² area, full GPU)", 2048]], value: 1536 } },
      { id: 2, type: "dropdown", props: { label: "Video Fluidity (Frames per Second)", choices: [["16", 16], ["32", 32], ["64", 64], ["128", 128]], value: 16 } },
      { id: 3, type: "radio", props: { label: "Scene Count", choices: [["1", 1], ["2", 2], ["3", 3], ["4", 4]], value: 1 } },
      { id: 4, type: "radio", props: { label: "Seconds per Scene", choices: [["3", 3], ["5", 5]], value: 3 } },
      { id: 5, type: "radio", props: { label: "Resolution", choices: [["384", 384], ["512", 512]], value: 384 } },
      { id: 6, type: "dropdown", props: { label: "Mode", choices: [["Fast", "fast"], ["Quality", "quality"]], value: "quality" } },
      { id: 7, type: "checkboxgroup", props: { label: "Sizes", choices: [512, 1024], value: [512] } },
      { id: 8, type: "dropdown", props: { label: "Raw resolution", choices: [1024, 1536, 2048], value: 1536 } },
      { id: 9, type: "image", props: { label: "Output" } },
    ],
    dependencies: [{ api_name: "generate", inputs: [1, 2, 3, 4, 5, 6, 7, 8], outputs: [9] }],
  });
  const [resolution, fps, sceneCount, sceneSeconds, factoryResolution, mode, sizes, rawResolution] = parsed.endpoints[0].fields;
  assert.deepEqual(resolution.choices.map((choice) => [choice.label, choice.value]), [
    ["1K (1024² area)", 1024], ["1.5K (1536² area)", 1536], ["2K (2048² area, full GPU)", 2048],
  ]);
  assert.equal(resolution.defaultValue, 1536);
  assert.equal(coerceChoiceValue(resolution.choices, "2048"), 2048);
  assert.equal(typeof coerceChoiceValue(resolution.choices, "2048"), "number");
  assert.deepEqual(fps.choices.map((choice) => [choice.label, choice.value]), [["16", 16], ["32", 32], ["64", 64], ["128", 128]]);
  assert.equal(coerceChoiceValue(fps.choices, "128"), 128);
  assert.deepEqual(sceneCount.choices.map((choice) => choice.value), [1, 2, 3, 4]);
  assert.deepEqual(sceneSeconds.choices.map((choice) => choice.value), [3, 5]);
  assert.deepEqual(factoryResolution.choices.map((choice) => choice.value), [384, 512]);
  assert.deepEqual(rawResolution.choices.map((choice) => choice.value), [1024, 1536, 2048]);
  assert.equal(rawResolution.defaultValue, 1536);
  assert.equal(coerceChoiceValue(rawResolution.choices, "1536"), 1536);
  assert.equal(typeof coerceChoiceValue(rawResolution.choices, "1536"), "number");
  assert.equal(mode.defaultValue, "quality");
  assert.equal(coerceChoiceValue(mode.choices, "fast"), "fast");
  assert.deepEqual(sizes.defaultValue, [512]);
  assert.deepEqual(sizes.defaultValue.map((value) => typeof value), ["number"]);
  assert.equal(defaultValueFor("select", "1024", resolution.choices), 1024);
});

test("public underscore-prefixed Gradio submit endpoints are runnable", () => {
  const parsed = parseSpaceConfig({
    version: "5.44.1",
    components: [
      { id: 1, type: "textbox", props: { label: "Prompt", lines: 2 } },
      { id: 2, type: "video", props: { label: "Generated video" } },
    ],
    dependencies: [
      { id: 1, api_name: "_on_scene_count_change", inputs: [1], outputs: [1], api_visibility: "private" },
      { id: 2, api_name: "_submit_t2v", inputs: [1], outputs: [2], api_visibility: null },
      { id: 3, api_name: "_private_job", inputs: [1], outputs: [2], api_visibility: "private" },
    ],
  });
  assert.deepEqual(parsed.endpoints.map((endpoint) => endpoint.apiName), ["_submit_t2v"]);
  assert.equal(taskFromEndpoints(parsed.endpoints), "video");
});

test("HTML-backed image result components keep their generation endpoints discoverable", () => {
  const parsed = parseSpaceConfig({
    version: "5.44.1",
    components: [
      { id: 1, type: "image", props: { label: "Select image to edit" } },
      { id: 2, type: "html", props: { label: "Output Image" } },
      { id: 3, type: "image", props: { label: "Use result as input" } },
    ],
    dependencies: [
      { id: 1, api_name: "edit_image_interface", inputs: [1], outputs: [2], api_visibility: null },
      { id: 2, api_name: "use_result_as_input", inputs: [3], outputs: [1] },
    ],
  });
  assert.deepEqual(
    parsed.endpoints.map((endpoint) => endpoint.apiName).sort(),
    ["edit_image_interface", "use_result_as_input"],
  );
  assert.equal(parsed.endpoints[0].apiName, "edit_image_interface", "a real image operation should rank ahead of use-result helper actions");
  assert.equal(taskFromEndpoints(parsed.endpoints), "image");
});

test("image editing ranks ahead of text-to-image and result-navigation actions", () => {
  const parsed = parseSpaceConfig({
    version: "5.44.1",
    components: [
      { id: 1, type: "image", props: { label: "Image to edit" } },
      { id: 2, type: "html", props: { label: "Output Image" } },
      { id: 3, type: "image", props: { label: "Use result as input" } },
      { id: 4, type: "textbox", props: { label: "Prompt", lines: 2 } },
      { id: 5, type: "html", props: { label: "Output Image" } },
    ],
    dependencies: [
      { id: 1, api_name: "text_to_image_interface", inputs: [4], outputs: [5] },
      { id: 2, api_name: "edit_image_interface", inputs: [1, 4], outputs: [2] },
      { id: 3, api_name: "use_result_as_input", inputs: [3], outputs: [1] },
    ],
  });
  assert.equal(parsed.endpoints[0].apiName, "edit_image_interface");
  assert.ok(parsed.endpoints.findIndex((endpoint) => endpoint.apiName === "text_to_image_interface") > 0);
});

test("Gradio skip_api State components are omitted from the public endpoint argument list", () => {
  const parsed = parseSpaceConfig({
    version: "6.1.0",
    components: [
      { id: 49, type: "state", skip_api: true, props: { value: null } },
      { id: 7, type: "gallery", props: { label: "Input Images", value: [] } },
      { id: 13, type: "textbox", props: { label: "Prompt" } },
      { id: 10, type: "gallery", props: { label: "Result" } },
    ],
    dependencies: [{ id: 1, api_name: "infer", inputs: [49, 7, 13], outputs: [10] }],
  });
  assert.deepEqual(parsed.endpoints[0].fields.map((field) => field.key), ["c7", "c13"]);
  assert.deepEqual(parsed.endpoints[0].fields.map((field) => field.type), ["gallery", "textarea"]);
});

test("Gallery components used as Gradio API inputs are exposed as multi-image fields", () => {
  const parsed = parseSpaceConfig({
    version: "6.1.0",
    api_prefix: "/gradio_api",
    components: [
      { id: 7, type: "gallery", props: { label: "Input Images", value: [] } },
      { id: 10, type: "gallery", props: { label: "Result", value: [] } },
    ],
    dependencies: [{ id: 1, api_name: "infer", inputs: [7], outputs: [10] }],
  });
  const field = parsed.endpoints[0].fields[0];
  assert.equal(field.type, "gallery");
  assert.equal(field.hidden, false);
  assert.deepEqual(field.defaultValue, []);
  assert.equal(taskFromEndpoints(parsed.endpoints), "image");
});

test("Gradio ImageSlider outputs are treated as image-generation endpoints", () => {
  const parsed = parseSpaceConfig({
    version: "6.28.0",
    api_prefix: "/gradio_api",
    components: [
      { id: 1, type: "image", props: { label: "Reference Face" } },
      { id: 2, type: "imageslider", props: { label: "Before / After" } },
      { id: 3, type: "number", props: { label: "Seed used" } },
    ],
    dependencies: [{ id: 1, api_name: "face_swap", inputs: [1], outputs: [2, 3] }],
  });
  assert.equal(parsed.endpoints[0].apiName, "face_swap");
  assert.equal(taskFromEndpoints(parsed.endpoints), "image");
});

test("safe media URLs are extracted from Gradio HTML results without rendering HTML", () => {
  const results = normalizeOutputs(
    '<div class="result"><img src="https://cdn.example.test/result.png" onerror="alert(1)"></div>',
    "Output Image",
    "https://space.example.test",
  );
  assert.deepEqual(results, [{
    kind: "image",
    url: "https://cdn.example.test/result.png",
    label: "Output Image",
  }]);
  const hostile = normalizeOutputs('<img src="javascript:alert(1)">', "Output Image");
  assert.equal(hostile[0].kind, "text");
});
test("Gradio 5 config resolves to the queue contract and honours private visibility", () => {
  const protocol = deriveProtocol({ config: gradio5Config, configPath: "/config" });
  assert.equal(protocol.mode, "queue");
  assert.equal(protocol.callPath, "/gradio_api/call");
  assert.deepEqual(protocol.streamEvents.complete, ["complete", "process_completed"]);
  const parsed = parseSpaceConfig(gradio5Config);
  assert.deepEqual(parsed.endpoints.map((e) => e.apiName), ["infer"]);
  const stateField = parsed.endpoints[0].fields.find((field) => field.key === "c12");
  assert.equal(stateField.hidden, true, "state inputs are hidden but kept for passthrough");
  assert.deepEqual(stateField.passthrough, { seed: 1 });
});

test("a prefixless config falls back to the path that served it, not a hardcoded default", () => {
  const servedFromOldBase = deriveProtocol({ config: gradio5NoPrefixConfig, configPath: "/config" });
  assert.equal(servedFromOldBase.base, "/gradio_api");
  const servedFromApi = deriveProtocol({ config: { ...gradio5NoPrefixConfig, version: "" }, configPath: "/api/config" });
  assert.equal(servedFromApi.base, "/api");
  assert.equal(servedFromApi.mode, "legacy");
});

test("an unversioned config is flagged unverified so the probe must confirm it", () => {
  const protocol = deriveProtocol({ config: unknownVersionConfig, configPath: "/config" });
  assert.equal(protocol.verified, false);
  assert.equal(protocol.mode, "predict");
});

test("config candidates are tried in a fixed order", () => {
  assert.deepEqual(configUrlCandidates("https://a-b.hf.space"), [
    "https://a-b.hf.space/config",
    "https://a-b.hf.space/gradio_api/config",
    "https://a-b.hf.space/api/config",
  ]);
});

test("endpoints without outputs or with bad names are dropped", () => {
  const parsed = parseSpaceConfig({
    version: "5.0.0",
    components: [{ id: 1, type: "textbox", props: {} }],
    dependencies: [
      { api_name: "no_out", inputs: [1], outputs: [] },
      { api_name: "bad name!", inputs: [1], outputs: [1] },
      { api_name: "js_fn", inputs: [1], outputs: [1] },
      { api_name: "ok", inputs: [1], outputs: [1] },
    ],
  });
  assert.deepEqual(parsed.endpoints.map((e) => e.apiName), ["ok"]);
});

test("failure classes drive queue decisions, and a 404 is a protocol problem", () => {
  assert.equal(classifyFailure(404, "Not Found"), FAILURE.protocol);
  assert.equal(classifyFailure(405, "Method Not Allowed"), FAILURE.protocol);
  assert.equal(classifyFailure(401, "Unauthorized"), FAILURE.auth);
  assert.equal(classifyFailure(402, "Payment required"), FAILURE.quota);
  assert.equal(classifyFailure(503, "Upstream unavailable"), FAILURE.transient);
  assert.equal(classifyFailure(200, "Space is sleeping"), FAILURE.waking);
  assert.equal(classifyFailure(200, "content policy blocked"), FAILURE.policy);
  assert.equal(classifyFailure(500, "boom"), FAILURE.fatal);
});

test("only waking and transient failures are retried automatically", () => {
  assert.equal(isRetryable(FAILURE.waking), true);
  assert.equal(isRetryable(FAILURE.transient), true);
  assert.equal(isRetryable(FAILURE.protocol), false);
  assert.equal(isRetryable(FAILURE.quota), false);
  assert.equal(isRetryable(FAILURE.fatal), false);
});

test("quota never invents a reset time; other classes back off", () => {
  assert.equal(retryDelay(FAILURE.quota, { now: 1000 }), null);
  assert.equal(retryDelay(FAILURE.quota, { resetAt: 5000, now: 1000 }), 4000);
  assert.equal(retryDelay(FAILURE.waking, { attempts: 0 }), 8000);
  assert.equal(retryDelay(FAILURE.waking, { attempts: 6 }), 300000);
  assert.equal(retryDelay(FAILURE.transient, { attempts: 0 }), 2000);
  assert.equal(retryDelay(FAILURE.transient, { attempts: 1 }), 4000);
  assert.equal(retryDelay(FAILURE.transient, { attempts: 2 }), 8000);
  assert.equal(retryDelay(FAILURE.transient, { attempts: 8 }), 60000);
  assert.equal(retryDelay(FAILURE.fatal, {}), null);
});

test("output normalization rejects hostile URLs instead of rendering them", () => {
  const injected = normalizeOutputs('https://x.test/a.png" onerror="alert(1)', "x");
  assert.equal(injected[0].kind, "text");
  const javascript = normalizeOutputs([{ url: "javascript:alert(1)" }], "x");
  assert.equal(javascript[0].kind, "text");
  const relative = normalizeOutputs("/file=/tmp/out.png", "x", "https://a-b.hf.space");
  assert.equal(relative[0].url, "https://a-b.hf.space/file=/tmp/out.png");
  assert.equal(relative[0].kind, "image");
  const video = normalizeOutputs([{ url: "https://x.test/c.mp4", mime_type: "video/mp4" }], "x");
  assert.equal(video[0].kind, "video");
});

test("SSE reader handles CRLF, progress, and completion", async () => {
  const seen = [];
  const data = await readGradioStream(
    streamOf('event: generating\r\ndata: {"progress":0.5}\r\n\r\nevent: complete\r\ndata: ["https://x.test/o.png"]\r\n\r\n'),
    { onProgress: (payload) => seen.push(payload) },
  );
  assert.deepEqual(data, ["https://x.test/o.png"]);
  assert.equal(seen[0].progress, 0.5);
});

test("SSE reader surfaces server errors with their text", async () => {
  await assert.rejects(
    readGradioStream(streamOf('event: error\ndata: "You have exceeded your GPU quota"\n\n')),
    /GPU quota/,
  );
  await assert.rejects(readGradioStream(streamOf("event: heartbeat\ndata: null\n\n")), /ended before/);
});

test("SSE reader accepts a process_completed frame with the output nested", async () => {
  const data = await readGradioStream(streamOf('event: process_completed\ndata: {"output":{"data":["https://x.test/a.png"]}}\n\n'));
  assert.deepEqual(data, ["https://x.test/a.png"]);
});

test("endpoint ranking does not treat run_benchmark as a generation endpoint", () => {
  const emptyEndpoint = (apiName) => ({ apiName, outputs: [], fields: [] });
  assert.equal(scoreEndpoint(emptyEndpoint("run_benchmark")), 0);
  assert.equal(scoreEndpoint(emptyEndpoint("run")), 16);
});
