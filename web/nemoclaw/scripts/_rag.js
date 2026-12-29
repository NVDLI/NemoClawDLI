// Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// RAG retrieval helpers: remote embeddings plus cosine scoring.

import {
  DEFAULT_EMBEDDING_MODEL, DEFAULT_MODEL_API_BASE_URL, fetchRetry, getEmbeddingApiBaseUrl, getEmbeddingConfig, getEmbeddingKey,
  getModelRequestPolicy, readModelJson, isDefaultModelApiBaseUrl, modelRequestCredentials, _apiHeaders,
} from "./_shared.js";
import { localizeCourseUiText } from "./_locale.js";

const EXAMPLE_VECTORS_URL = new URL("../assets/example_vectors.json", import.meta.url);
let exampleVectors = null;

// The inverse of packVector() in scripts/materials/build_example_vectors.mjs.
function unpackVector({ scale, data }) {
  const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return Array.from({ length: bytes.length / 2 }, (_, index) => view.getInt16(index * 2, true) * scale);
}

// Vectors the course computed ahead for its own example texts, or null when any text is not one of them.
async function shippedVectors(texts, inputType, model) {
  try {
    exampleVectors ||= fetch(EXAMPLE_VECTORS_URL).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)));
    const asset = await exampleVectors;
    if (asset.model !== model) return null;
    const known = new Map(asset.vectors.filter(item => item.type === inputType).map(item => [item.text, item]));
    return texts.every(text => known.has(text)) ? texts.map(text => unpackVector(known.get(text))) : null;
  } catch (_) {
    exampleVectors = null;
    return null;
  }
}

const EXAMPLE_VECTORS_NOTICE = "The embedding service is not answering, so this step uses vectors the course computed ahead with the same model. Text you change needs the live service.";

async function embeddingFailure(response) {
  // NVIDIA reports a hosted model that is down as HTTP 400, which is not a problem with the request.
  const down = response.status >= 500 || /DEGRADED/.test(await response.text().catch(() => ""));
  const reason = response.status === 429 ? "rate limited" :
    response.status === 401 || response.status === 403 ? "credential rejected" :
    down ? "upstream unavailable or starting" : "request rejected";
  const next = down ? "Try again later." : "Check Request handling in course setup.";
  return new Error(`Embedding request failed: HTTP ${response.status} (${reason}). ${next}`);
}

// Embed one or more strings and always return a list of vectors.
export async function embed(input, { model = null, inputType = "query", signal = null, notice = null } = {}) {
  /* @doc <code>helpers.embed(text, {model, inputType})</code> ::
       POST to the persistent embedding route <code>{cfg.url}/embeddings</code>.
       Returns an array of vectors (numbers[]). NVIDIA embed models require <code>inputType:
       "query"</code> or <code>"passage"</code>. When the default route fails, the
       course's own example texts use vectors computed ahead with the same model, and the cell says so.
  */
  const cfg = await getEmbeddingConfig();
  const key = getEmbeddingKey();
  if (cfg.needsKey && !key) {
    throw new Error("Embedding key missing. Open the course setup and configure the persistent embedding route.");
  }
  const headers = _apiHeaders(cfg, key);
  const useModel = isDefaultModelApiBaseUrl(cfg.url) && cfg.model === DEFAULT_EMBEDDING_MODEL
    ? (model || cfg.model) : cfg.model;
  const body = {
    input: Array.isArray(input) ? input : [input],
    model: useModel,
    input_type: inputType,
  };
  let r, failure;
  try {
    r = await fetchRetry(`${cfg.url}/embeddings`, {
      signal, method: "POST", headers, body: JSON.stringify(body), credentials: modelRequestCredentials(cfg.url),
    }, getModelRequestPolicy());
    if (!r.ok) failure = await embeddingFailure(r);
  } catch (error) {
    signal?.throwIfAborted();
    failure = error;
  }
  if (failure) {
    // A rejected key or a learner's own service is theirs to fix, so those errors are never covered up.
    const replaceable = getEmbeddingApiBaseUrl() === DEFAULT_MODEL_API_BASE_URL && ![401, 403].includes(r?.status);
    const vectors = replaceable ? await shippedVectors(body.input, inputType, useModel) : null;
    signal?.throwIfAborted();
    if (!vectors) throw failure;
    notice?.(localizeCourseUiText(EXAMPLE_VECTORS_NOTICE));
    return vectors;
  }
  const data = await readModelJson(r, signal);
  signal?.throwIfAborted();
  return data.data.map(d => d.embedding);
}

// Score equal-length vectors; closer to 1 means closer match.
export function cosineSim(a, b) {
  /* @doc <code>helpers.cosineSim(a, b)</code> ::
       Cosine similarity between two vectors. Closer to 1 = closer match. The standard retrieval
       primitive.
  */
  let dot = 0, na = 0, nb = 0;
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length
      || a.some(x => !Number.isFinite(x)) || b.some(x => !Number.isFinite(x)))
    throw new Error("Cosine similarity requires finite vectors with the same nonzero dimension.");
  const n = a.length;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-12);
}
