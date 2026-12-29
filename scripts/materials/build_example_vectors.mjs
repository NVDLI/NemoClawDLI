#!/usr/bin/env node
// Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Builds web/nemoclaw/assets/example_vectors.json: vectors for the texts the lesson exercises embed as
// shipped. helpers.embed() uses them only when the hosted embedding service fails.
//
//   python3 scripts/validation/with_locale_pages.py -- node scripts/materials/build_example_vectors.mjs
//       embed every text and write the asset; --check compares it with the lessons, offline
//
// The texts are not listed here. Each lesson's cells run with a recording embed(), in every published
// language, so an added, edited, or newly translated exercise changes what the asset must hold.
//
// The build reads the bearer key from NVIDIA_API_KEY. While the hosted service is down, set
// NEMOCLAW_EMBEDDING_API_BASE_URL to a server that runs the same model from its open weights
// (nvidia/Nemotron-3.5-Embed-1B-BF16); a test compares the result with vectors from the service.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const COURSE = path.join(ROOT, 'web/nemoclaw');
export const ASSET = path.join(COURSE, 'assets/example_vectors.json');
const API = (process.env.NEMOCLAW_EMBEDDING_API_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/$/, '');
const BATCH = 16;

// The course directory of every language: translations rewrite the example texts, and pages exist only once
// with_locale_pages.py has materialized them.
function lessonRoots() {
  const pages = process.env.NEMOCLAW_LOCALE_PAGES;
  if (!pages) return [COURSE];
  const locales = fs.readdirSync(pages, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => {
    const root = ['web/nemoclaw', 'nemoclaw'].map(course => path.join(pages, name, course)).find(directory => fs.existsSync(directory));
    if (!root) throw new Error(`no lessons for language ${name} in ${pages}`);
    return root;
  });
  if (!locales.length) throw new Error(`no languages in ${pages}`);
  return [COURSE, ...locales];
}

// 16-bit steps of `scale`, base64 of little-endian integers: a third of the size of decimal text, and closer to
// the original than the five decimals the service's own values need.
export function packVector(vector) {
  const scale = Math.max(...vector.map(Math.abs)) / 32767;
  const data = Buffer.alloc(vector.length * 2);
  vector.forEach((value, index) => data.writeInt16LE(Math.round(value / scale), index * 2));
  return { scale, data: data.toString('base64') };
}

// Stands in for any browser or course value a lesson script touches while it mounts its cells.
const inert = () => new Proxy(function () {}, {
  get: (_, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : inert(),
  apply: () => inert(),
  construct: () => inert(),
  set: () => true,
});

function mountedCells(html) {
  const cells = [];
  const mounts = {
    mountRunCell: (_, spec) => cells.push([spec.code]),
    mountCanvasFlow: (_, spec) => {
      // Run each node after every node that feeds it, as the canvas does.
      const waiting = new Map(spec.nodes.map(node => [node.id, new Set(spec.edges.filter(e => e.to === node.id).map(e => e.from))]));
      const ordered = [];
      while (waiting.size) {
        const [id] = [...waiting].find(([, needs]) => ![...needs].some(need => waiting.has(need))) || [];
        if (!id) throw new Error('a canvas has a cycle');
        waiting.delete(id);
        ordered.push(spec.nodes.find(node => node.id === id).code);
      }
      cells.push(ordered);
    },
  };
  for (const [, body] of html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) {
    if (!/mountRunCell|mountCanvasFlow/.test(body)) continue;
    const names = new Set();
    const script = body.replace(/^\s*import\s*\{([^}]*)\}\s*from\s*["'][^"']+["'];?/gm, (_, list) => {
      list.split(',').map(name => name.trim().split(/\s+as\s+/).at(-1)).filter(Boolean).forEach(name => names.add(name));
      return '';
    });
    const scope = { document: inert(), window: inert(), hljs: inert(), localStorage: inert(), sessionStorage: inert() };
    for (const name of names) scope[name] = mounts[name] || inert();
    new Function(...Object.keys(scope), script)(...Object.values(scope));
  }
  return cells;
}

async function embeddedTexts(cells, model) {
  const texts = [];
  for (const steps of cells) {
    const state = {};
    const embed = async (input, { inputType = 'query', model: requested = model } = {}) => {
      if (requested !== model) return [].concat(input).map(() => [1, 0]);
      for (const text of [].concat(input)) texts.push({ type: inputType, text });
      return [].concat(input).map((_, index) => [1, index]);
    };
    // Answers with a tool call when tools are offered, using the learner's words, then with text.
    const chat = async ({ messages, tools }) => {
      const question = messages.findLast(message => message.role === 'user')?.content || '';
      const tool_calls = tools?.length
        ? [{ id: 'call', type: 'function', function: { name: tools[0].function.name, arguments: JSON.stringify({ question }) } }] : [];
      const message = { role: 'assistant', content: tool_calls.length ? '' : 'recorded', tool_calls };
      const finish_reason = tool_calls.length ? 'tool_calls' : 'stop';
      return { ...message, finish_reason, usage: {}, choices: [{ message, finish_reason }] };
    };
    const helpers = new Proxy({
      embed, chat, chatStream: chat, cosineSim: () => 1,
      getEmbeddingConfig: async () => ({ url: API, model }),
    }, { get: (known, key) => known[key] ?? inert() });
    for (const code of steps) {
      if (!steps.some(step => /helpers\.embed\(/.test(step))) break;
      await new Function('helpers', 'state', `return (async () => {\n${code}\n})();`)(helpers, state);
    }
  }
  return texts;
}

// Alternatives a lesson writes out next to its default: a commented assignment or an EXAMPLES entry.
function suggestedTexts(cells) {
  return cells.filter(steps => steps.some(code => /helpers\.embed\(/.test(code))).flatMap(steps => steps.flatMap(code => {
    const literal = /"((?:[^"\\]|\\.)*)"/g;
    const examples = /const EXAMPLES = ([[{][\s\S]*?\n[\]}]);/.exec(code)?.[1] || '';
    const commented = [...code.matchAll(/^\/\/ state\.query = ("(?:[^"\\]|\\.)*")/gm)].map(match => match[1]).join('\n');
    const type = /inputType: "passage"/.test(code) ? 'passage' : 'query';
    return [...`${examples}\n${commented}`.matchAll(literal)].map(match => ({ type, text: JSON.parse(match[0]) }));
  }));
}

export async function requiredTexts() {
  const model = /DEFAULT_EMBEDDING_MODEL = "([^"]+)"/.exec(fs.readFileSync(path.join(COURSE, 'scripts/_shared.js'), 'utf8'))[1];
  const found = new Map();
  const roots = lessonRoots();
  for (const root of roots) {
    for (const file of fs.readdirSync(root).filter(name => name.endsWith('.html')).sort()) {
      const html = fs.readFileSync(path.join(root, file), 'utf8');
      if (!html.includes('helpers.embed(')) continue;
      const cells = mountedCells(html);
      for (const item of [...await embeddedTexts(cells, model), ...suggestedTexts(cells)]) found.set(`${item.type}\n${item.text}`, item);
    }
  }
  return { model, texts: [...found.values()], everyLanguage: roots.length > 1 };
}

export function assetProblems(asset, { model, texts }) {
  const problems = [];
  if (asset.model !== model) problems.push(`the asset was built with ${asset.model}, the course uses ${model}`);
  const key = ({ type, text }) => `${type}: ${text}`;
  const have = new Set(asset.vectors.map(key));
  // An unused vector is not a problem: a translated page shows English until its translation is reviewed again.
  for (const item of new Set(texts.map(key))) if (!have.has(item)) problems.push(`no vector for ${item}`);
  for (const { text, scale, data } of asset.vectors) {
    if (!(scale > 0) || Buffer.from(data || '', 'base64').length !== asset.dimensions * 2) problems.push(`malformed vector for ${text}`);
  }
  return problems;
}

async function embedBatch(model, type, input) {
  const response = await fetch(`${API}/embeddings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(process.env.NVIDIA_API_KEY ? { authorization: `Bearer ${process.env.NVIDIA_API_KEY}` } : {}) },
    body: JSON.stringify({ model, input, input_type: type }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`embedding request failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
  return (await response.json()).data.map(item => item.embedding);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const required = await requiredTexts();
  if (!required.everyLanguage) {
    throw new Error('translated lessons are missing; run this through scripts/validation/with_locale_pages.py, as the header shows');
  }
  if (process.argv.includes('--list')) {
    for (const { type, text } of required.texts) console.log(`${type}\t${text}`);
  } else if (process.argv.includes('--check')) {
    const problems = fs.existsSync(ASSET) ? assetProblems(JSON.parse(fs.readFileSync(ASSET, 'utf8')), required) : [`missing ${ASSET}`];
    problems.forEach(problem => console.error(`DRIFT: ${problem}`));
    if (problems.length) process.exitCode = 1;
    else console.log(`example vectors: OK (${required.texts.length} texts)`);
  } else {
    const vectors = [];
    let dimensions = 0;
    for (const type of ['passage', 'query']) {
      const items = required.texts.filter(item => item.type === type);
      for (let start = 0; start < items.length; start += BATCH) {
        const batch = items.slice(start, start + BATCH);
        const embedded = await embedBatch(required.model, type, batch.map(item => item.text));
        dimensions ||= embedded[0].length;
        batch.forEach((item, index) => vectors.push({ ...item, ...packVector(embedded[index]) }));
      }
    }
    const asset = { model: required.model, dimensions, generated: new Date().toISOString().slice(0, 10), vectors };
    const problems = assetProblems(asset, required);
    if (problems.length) throw new Error(problems.join('\n'));
    fs.writeFileSync(ASSET, `${JSON.stringify(asset)}\n`);
    console.log(`wrote ${path.relative(ROOT, ASSET)}: ${vectors.length} vectors, ${Math.round(fs.statSync(ASSET).size / 1024)} KB`);
  }
}
