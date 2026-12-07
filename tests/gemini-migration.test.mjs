import assert from "node:assert/strict";
import process from "node:process";
import { ReadableStream } from "node:stream/web";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { URL } from "node:url";
import { TextEncoder } from "node:util";

const { Response } = globalThis;
process.env.GOOGLE_AI_API_KEY = "gemini-migration-test-placeholder";
const { generateContentStreaming, generateContentWithRetry, generateTextFromImage } = await import("../services/gen-ai.ts");

const lite = "gemini-3.5-flash-lite";
const flash = "gemini-3.6-flash";
const prompt = "Review a fictional résumé for a lighthouse attendant.";
const image = { mimeType: "image/png", data: "AA==" };
const candidate = (text) => ({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }] });
const ok = (text) => Response.json(candidate(text));
const providerError = (status) => ({ error: { code: status, message: "Synthetic provider detail" } });
const fail = (status) => Response.json(providerError(status), { status });

function mockGemini(t, responses, overrides = {}) {
  for (const key of ["PRIMARY", "REFINE", "IMAGE", "FALLBACK"]) {
    const name = `GEMINI_${key}_MODEL`;
    const original = process.env[name];
    if (key in overrides) process.env[name] = overrides[key];
    else delete process.env[name];
    t.after(() => {
      if (original === undefined) delete process.env[name];
      else process.env[name] = original;
    });
  }
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const [, model, method] = new URL(url).pathname.match(/\/models\/([^:]+):(.+)$/);
    requests.push({ model, method, ...JSON.parse(init.body) });
    assert.ok(responses.length, "Unexpected Gemini request");
    return responses.shift();
  });
  return requests;
}

function config(mime = "application/json", tokens = 8192, thinkingLevel = "MINIMAL") {
  return { responseMimeType: mime, maxOutputTokens: tokens, thinkingConfig: { thinkingLevel } };
}

function stream(...chunks) {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}
const event = (text) => `data: ${JSON.stringify(candidate(text))}\n\n`;

test("default and blank models send compatible JSON configuration", async (t) => {
  const requests = mockGemini(t, [ok("{}"), fail(404), ok("{}")], { REFINE: " ", FALLBACK: "" });
  assert.equal(await generateContentWithRetry(prompt), "{}");
  assert.equal(await generateContentWithRetry(prompt, [], 2, true), "{}");
  assert.deepEqual(requests.map(({ model, generationConfig }) => [model, generationConfig]), [
    [lite, config()], [lite, config()], [flash, config("application/json", 8192, "MEDIUM")],
  ]);
});

test("role overrides select distinct models and refinement ends with a user turn", async (t) => {
  const requests = mockGemini(t, [ok("{}"), ok("{}"), fail(404), ok("Fictional résumé")],
    { PRIMARY: " models/primary-test ", REFINE: "refine-test", IMAGE: "image-test", FALLBACK: "fallback-test" });
  await generateContentWithRetry(prompt);
  const message = (role, text) => ({ role, parts: [{ text }] });
  await generateContentWithRetry(prompt, [message("user", "Previous request"), message("assistant", "Previous edit"),
    message("user", "Current request")], 1, true);
  assert.deepEqual(requests[1].contents, [message("user", "Previous request"), message("model", "Previous edit"),
    message("user", prompt)]);
  assert.equal(await generateTextFromImage(prompt, image), "Fictional résumé");
  assert.deepEqual(requests.map(({ model }) => model), ["primary-test", "refine-test", "image-test", "fallback-test"]);
  assert.deepEqual(requests.slice(2).map(({ contents, generationConfig }) => [contents[0].parts[1], generationConfig]), [
    [{ inlineData: image }, config("text/plain", 4096)], [{ inlineData: image }, config("text/plain", 4096, "MEDIUM")],
  ]);
});

test("transient retries are bounded and identical models are not requested twice as fallback", async (t) => {
  const requests = mockGemini(t, [fail(503), fail(503)], { PRIMARY: "same-model", FALLBACK: "models/same-model" });
  await assert.rejects(generateContentWithRetry(prompt, [], 2), { status: 503 });
  assert.deepEqual(requests.map(({ model }) => model), ["same-model", "same-model"]);
});

test("rate limits retry the primary before using a single fallback attempt", async (t) => {
  const requests = mockGemini(t, [fail(429), fail(429), fail(429)]);
  await assert.rejects(generateContentWithRetry(prompt, [], 2), { status: 429 });
  assert.deepEqual(requests.map(({ model }) => model), [lite, lite, flash]);
});

test("invalid requests and authentication failures stop without retrying", async (t) => {
  const requests = mockGemini(t, [fail(400), fail(401), fail(403)]);
  await assert.rejects(generateContentWithRetry(prompt), { status: 400, message: "Gemini request failed (HTTP 400)." });
  await assert.rejects(generateTextFromImage(prompt, image), { status: 401 });
  await assert.rejects(generateContentStreaming(prompt, assert.fail), { status: 403 });
  assert.deepEqual(requests.map(({ model }) => model), [lite, lite, lite]);
});

test("a pre-output stream failure falls back once and normal streaming emits ordered chunks", async (t) => {
  const requests = mockGemini(t, [fail(404), ok("{}"), stream(event("{"), event("}"))]);
  const completed = [];
  const complete = async (text) => {
    await setImmediate();
    completed.push(text);
  };
  assert.equal(await generateContentStreaming(prompt, assert.fail, complete), "{}");
  const chunks = [];
  assert.equal(await generateContentStreaming(prompt, (...chunk) => chunks.push(chunk), complete), "{}");
  assert.deepEqual(chunks, [["{", "{"], ["}", "{}"]]);
  assert.deepEqual(completed, ["{}", "{}"]);
  assert.deepEqual(requests.map(({ model, method, generationConfig }) => [model, method, generationConfig]), [
    [lite, "streamGenerateContent", config("text/plain")],
    [flash, "generateContent", config("application/json", 8192, "MEDIUM")],
    [lite, "streamGenerateContent", config("text/plain")],
  ]);
});

test("failure after a streamed chunk never repeats the request or completes the stream", async (t) => {
  const requests = mockGemini(t, [stream(event('{"score":'), JSON.stringify(providerError(503)))]);
  const chunks = [];
  await assert.rejects(generateContentStreaming(prompt, (...chunk) => chunks.push(chunk), assert.fail), { status: 503 });
  assert.deepEqual(chunks, [['{"score":', '{"score":']]);
  assert.equal(requests.length, 1);
});
