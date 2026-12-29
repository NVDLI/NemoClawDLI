// Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ASSET, assetProblems, packVector, requiredTexts } from '../../scripts/materials/build_example_vectors.mjs';
import { canvasRuntime, sharedRuntime } from './course_runtime_fixture.mjs';

const { bindRunSignal } = canvasRuntime;
const { embed, cosineSim, setEmbeddingApiBaseUrl, setIframeProxyMode, setModelRequestRetries } = sharedRuntime;
const MODEL = 'nvidia/nemotron-3.5-embed-1b';
const DOWN = '{"status":400,"title":"Bad Request","detail":"Function id \'x\': DEGRADED function cannot be invoked"}';
const required = await requiredTexts();
const english = new Set(required.texts.map(item => item.text));
const example = required.texts.find(item => item.type === 'passage').text;

// A course page with a saved key. `answer` stands in for the embedding service; the asset is the real file.
function page(t, answer, { asset = () => new Response(fs.readFileSync(ASSET)) } = {}) {
  const names = ['fetch', 'localStorage', 'sessionStorage', 'location', 'document'];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const storage = () => {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
  };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  globalThis.sessionStorage.setItem('nvapi', 'nvapi-fixture');
  globalThis.location = new URL('https://nvdli.github.io/NemoClawDLI/nemoclaw/02b-rag.html');
  globalThis.document = { documentElement: { lang: 'en' } };
  setIframeProxyMode(false);
  setModelRequestRetries(0);
  const calls = { service: 0, asset: 0 };
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/example_vectors.json')) { calls.asset++; return asset(); }
    calls.service++;
    return answer(options);
  };
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return calls;
}

test('the asset holds every text the lessons embed', () => {
  assert.ok(required.texts.length > 40, 'the recorder found the lesson exercises');
  assert.deepEqual(assetProblems(JSON.parse(fs.readFileSync(ASSET, 'utf8')), required), []);
});

test('an added or edited lesson text, a damaged vector, and a model change are all drift', () => {
  const asset = { model: MODEL, dimensions: 2, vectors: [{ type: 'query', text: 'a', ...packVector([1, 0]) }] };
  const lesson = texts => ({ model: MODEL, texts: texts.map(([type, text]) => ({ type, text })) });
  assert.deepEqual(assetProblems(asset, lesson([['query', 'a']])), []);
  assert.deepEqual(assetProblems(asset, lesson([['query', 'a'], ['query', 'b']])), ['no vector for query: b']);
  assert.deepEqual(assetProblems(asset, lesson([['passage', 'a']])), ['no vector for passage: a']);
  assert.equal(assetProblems({ ...asset, model: 'other' }, lesson([['query', 'a']])).length, 1);
  assert.equal(assetProblems({ ...asset, vectors: [{ type: 'query', text: 'a', ...packVector([1]) }] }, lesson([['query', 'a']])).length, 1);
});

test('a translated lesson adds its own texts, and a language without lessons is an error', async t => {
  const pages = fs.mkdtempSync(path.join(os.tmpdir(), 'example-vectors-'));
  const previous = process.env.NEMOCLAW_LOCALE_PAGES;
  t.after(() => {
    if (previous === undefined) delete process.env.NEMOCLAW_LOCALE_PAGES;
    else process.env.NEMOCLAW_LOCALE_PAGES = previous;
    fs.rmSync(pages, { recursive: true });
  });
  process.env.NEMOCLAW_LOCALE_PAGES = pages;
  await assert.rejects(requiredTexts(), /no languages/);
  const lessons = path.join(pages, 'xx/web/nemoclaw');
  fs.mkdirSync(lessons, { recursive: true });
  fs.writeFileSync(path.join(lessons, 'a-new-lesson.html'),
    '<script type="module">import { mountRunCell } from "./x.js";\nmountRunCell("#a", { code: `return helpers.embed(["translated text"], { inputType: "passage" });` });</script>');
  const { texts } = await requiredTexts();
  assert.deepEqual(texts.filter(item => !english.has(item.text)), [{ type: 'passage', text: 'translated text' }]);
  fs.renameSync(path.join(pages, 'xx/web'), path.join(pages, 'xx/moved'));
  await assert.rejects(requiredTexts(), /no lessons for language xx/);
});

test('packing keeps a vector to within one part in 60,000 of its largest value', async t => {
  const { embed } = await import('../../web/nemoclaw/scripts/_rag.js?packing');
  const vector = Array.from({ length: 2048 }, (_, index) => Math.sin(index * 1.7) / 45);
  page(t, () => new Response(DOWN, { status: 400 }), {
    asset: () => Response.json({ model: MODEL, dimensions: 2048, vectors: [{ type: 'query', text: 'a', ...packVector(vector) }] }),
  });
  const [unpacked] = await embed('a');
  const largest = Math.max(...vector.map(Math.abs));
  assert.equal(unpacked.length, vector.length);
  assert.ok(vector.every((value, index) => Math.abs(value - unpacked[index]) <= largest / 60000));
});

// The index was built by the hosted service. Its questions find their passages here only if one model made both files.
test('shipped vectors belong to the same model as the prebuilt index', async t => {
  page(t, () => new Response(DOWN, { status: 400 }));
  const index = JSON.parse(fs.readFileSync(path.join(path.dirname(ASSET), 'rag_index.json')));
  const passages = [...english].filter(text => required.texts.some(item => item.text === text && item.type === 'passage'));
  const vectors = await embed(passages, { inputType: 'passage' });
  for (const [question, topic] of [[/cosine similarity/, /cosine similarity/i], [/OpenShell/, /OpenShell/], [/retrieval-augmented/, /retrieval-augmented/i]]) {
    const { text, vec } = index.queries.find(item => question.test(item.text));
    const ranked = passages.map((passage, at) => ({ passage, score: cosineSim(vec, vectors[at]) })).sort((a, b) => b.score - a.score);
    assert.match(ranked[0].passage, topic, text);
    assert.ok(ranked[0].score > 0.3, ` scored score`);
  }
});

test('a live answer is used and the asset is never loaded', async t => {
  const calls = page(t, () => Response.json({ data: [{ embedding: [3, 4] }] }));
  assert.deepEqual(await embed(example, { inputType: 'passage' }), [[3, 4]]);
  assert.deepEqual(calls, { service: 1, asset: 0 });
});

for (const [name, answer] of Object.entries({
  'reports a degraded model': () => new Response(DOWN, { status: 400 }),
  'is unavailable': () => new Response('', { status: 503 }),
  'cannot be reached': () => { throw new TypeError('Failed to fetch'); },
})) {
  test(`example texts work and say so when the service ${name}`, async t => {
    const calls = page(t, answer);
    const lines = [];
    const helpers = bindRunSignal({ embed, log: line => lines.push(line) }, new AbortController().signal);
    const [vector] = await helpers.embed(example, { inputType: 'passage' });
    assert.ok(cosineSim(vector, vector) > 0.999 && vector.length > 1000);
    assert.ok(calls.asset <= 1, 'one page loads the asset once');
    await helpers.embed(example, { inputType: 'passage' });
    assert.equal(lines.length, 1, 'one run says it once');
    assert.match(lines[0], /computed ahead with the same model/);
    globalThis.document.documentElement.lang = 'es-ES';
    await helpers.embed(example, { inputType: 'passage' });
    assert.match(lines[1], /servicio de embeddings no responde/);
  });
}

test('a shipped vector is never used for other text, another input type, or a partly known batch', async t => {
  page(t, () => new Response(DOWN, { status: 400 }));
  for (const [input, inputType] of [['my own text', 'passage'], [example, 'query'], [[example, 'my own text'], 'passage']]) {
    await assert.rejects(embed(input, { inputType }), /HTTP 400 \(upstream unavailable or starting\)\. Try again later\./);
  }
});

test('a rejected key, a bad request, and another service keep their own errors', async t => {
  const calls = page(t, () => new Response('{"detail":"Authorization failed"}', { status: 403 }));
  await assert.rejects(embed(example, { inputType: 'passage' }), /credential rejected/);
  assert.equal(calls.asset, 0);
  globalThis.fetch = async () => new Response(DOWN, { status: 400 });
  setEmbeddingApiBaseUrl('https://embedding.example.test/v1');
  globalThis.sessionStorage.setItem('nemoclaw_embedding_api_key_v1', 'fixture');
  await assert.rejects(embed(example, { inputType: 'passage' }), /HTTP 400/);
});

test('a missing or outdated asset leaves the service error in place', async t => {
  // A second copy of the module, because a page keeps the asset once it has loaded.
  const { embed } = await import('../../web/nemoclaw/scripts/_rag.js?without-asset');
  let asset = () => new Response('', { status: 404 });
  page(t, () => new Response(DOWN, { status: 400 }), { asset: () => asset() });
  await assert.rejects(embed(example, { inputType: 'passage' }), /HTTP 400/);
  asset = () => Response.json({ model: 'retired/model', dimensions: 2, vectors: [{ type: 'passage', text: example, ...packVector([1, 0]) }] });
  await assert.rejects(embed(example, { inputType: 'passage' }), /HTTP 400/);
});

test('stopping a cell stops it, even while the service is down', async t => {
  const controller = new AbortController();
  const calls = page(t, () => { controller.abort(); throw new TypeError('Failed to fetch'); });
  await assert.rejects(embed(example, { inputType: 'passage', signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls.asset, 0);
});
