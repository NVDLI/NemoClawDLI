#!/usr/bin/env python3
# Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Exercise high-risk course runtime handoffs in host-native Chromium."""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.runtime.host_browser import BrowserRuntimeError, environment, run_node
from scripts.runtime.html_document import script_body_by_id_strict
from scripts.build.project_artifact_manifests import mirror_roots

LOCALE_PAGES = ("index.html", "02c-deep.html", "03a-kickstart.html", "03c-always-on.html", "04a-safety.html")


def discover_artifact_locales(site: Path) -> list[dict[str, str]]:
    """Resolve published locale routes before opening any browser pages."""
    site = site.resolve()
    manifest = site / "languages.json"
    if not manifest.exists() and site == ROOT / "web":
        return [{"code": "en", "locale": "en", "url": "nemoclaw/"}]
    data = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema") != "nemoclaw-languages/1" or data.get("default") != "en":
        raise ValueError("languages.json must declare the published language schema and English default")
    languages = data.get("languages")
    if not isinstance(languages, list) or not languages:
        raise ValueError("languages.json has no declared languages")
    routes = []
    codes, urls = set(), set()
    for row in languages:
        if not isinstance(row, dict):
            raise ValueError("languages.json contains a malformed language declaration")
        code, locale, url = (row.get(field) for field in ("code", "locale", "url"))
        if (not isinstance(code, str) or not re.fullmatch(r"[a-z]{2,3}(?:-[a-z0-9]{2,8})*", code)
                or not isinstance(locale, str) or not re.fullmatch(r"[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*", locale)
                or not isinstance(url, str) or not re.fullmatch(r"(?:[a-z0-9][a-z0-9-]*/)*nemoclaw/", url)
                or code in codes or url in urls):
            raise ValueError(f"languages.json contains an unsafe or duplicate locale route: {row!r}")
        codes.add(code)
        urls.add(url)
        course = site / url
        for leaf in LOCALE_PAGES:
            page = (course / leaf).resolve()
            if not page.is_relative_to(site) or not page.is_file():
                raise ValueError(f"declared locale {code} is missing a required route: {url}{leaf}")
        if code == "en":
            if locale != "en":
                raise ValueError("the English route must declare locale en")
        else:
            metadata = json.loads((course / "assets/locale.json").read_text(encoding="utf-8"))
            if (not isinstance(metadata, dict) or metadata.get("schema") != "nemoclaw-locale/1"
                    or metadata.get("url_code") != code or metadata.get("locale") != locale):
                raise ValueError(f"declared locale {code} does not match its delivered locale metadata")
        routes.append({"code": code, "locale": locale, "url": url})
    if "en" not in codes:
        raise ValueError("languages.json is missing its English default route")
    # Locale metadata is removable; discover the delivered course independently
    # from its authored profile/interface contracts and executable lesson pages.
    consumers = {path.parent for name in ("lesson-map.json", "interface-inventory.json")
                 for path in site.rglob(name)}
    consumers.update(path.parent.parent for path in site.glob("**/assets/locale.json"))
    for page in site.rglob("*.html"):
        if ((page.parent / "scripts/_shared.js").is_file()
                and re.search(r"\bdata-learning-id\s*=", page.read_text(encoding="utf-8"))):
            consumers.add(page.parent)
    source_mirrors = mirror_roots(site)
    for course in sorted(consumers):
        route = course.relative_to(site).as_posix() + "/"
        if route not in urls:
            # The existing manifest projector owns authoring mirrors separately
            # from published locale routes. Prove both rebased manifests still
            # resolve to this artifact's complete declared routes before using
            # that role; a directory name alone cannot excuse an undeclared course.
            if course.parent.name == "web" and course.parents[1] in source_mirrors:
                skill = course / "SKILL.html"
                body = script_body_by_id_strict(skill.read_text(encoding="utf-8"), "skill-meta") if skill.is_file() else None
                metadata = json.loads(body) if body else {}
                if not isinstance(metadata, dict):
                    raise ValueError(f"source mirror has malformed directory provenance: {route}")
                source_dir, self_path = metadata.get("source_dir"), metadata.get("self_path")
                directory_source = (metadata.get("schema") == "dir-skill/1.0"
                                    and metadata.get("node_type") == "directory-explorer" and source_dir == route)
                hub_source = (metadata.get("node_type") == "hub" and metadata.get("level") == "course"
                              and metadata.get("surface") == "web" and metadata.get("course") == course.name
                              and isinstance(self_path, str) and not Path(self_path).is_absolute()
                              and Path(self_path).name == "SKILL.html"
                              and ".." not in Path(self_path).parts
                              and route.endswith(Path(self_path).parent.as_posix() + "/"))
                if not directory_source and not hub_source:
                    raise ValueError(f"source mirror is missing its directory provenance: {route}")
                for destination in (course.parents[1], course.parent):
                    manifest_path = destination / "languages.json"
                    if not manifest_path.is_file():
                        raise ValueError(f"source mirror is missing language provenance: {route}")
                    projected = json.loads(manifest_path.read_text(encoding="utf-8"))
                    if not isinstance(projected, dict) or not isinstance(projected.get("languages"), list):
                        raise ValueError(f"source mirror has malformed language provenance: {route}")
                    for row in projected["languages"]:
                        if not isinstance(row, dict) or not isinstance(row.get("url"), str):
                            raise ValueError(f"source mirror has malformed language provenance: {route}")
                        target = (destination / row["url"]).resolve()
                        if not target.is_relative_to(site):
                            raise ValueError(f"source mirror language provenance escapes artifact: {route}")
                        row["url"] = target.relative_to(site).as_posix() + "/"
                    if projected != data:
                        raise ValueError(f"source mirror language provenance differs from published routes: {route}")
                continue
            raise ValueError(f"delivered locale route is missing from languages.json: {route}")
    return routes


RUNTIME_JS = r"""
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const root = process.env.SITE_ROOT || '/site';
const port = Number(process.env.SITE_PORT || 4198);
const timeoutMs = Number(process.env.AUDIT_TIMEOUT_MS || 120000);
const locales = JSON.parse(process.env.ARTIFACT_LOCALES);
const english = locales.find(locale => locale.code === 'en');
const retiredBillingHeader = 'x-billing-' + 'source';
let activityRequests = 0;
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2' };

function safeJoin(base, urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const out = path.resolve(base, clean);
  if (!out.startsWith(path.resolve(base))) throw new Error('path escape');
  return out;
}
const server = http.createServer((req, res) => {
  let file;
  try { file = safeJoin(root, req.url || '/'); } catch (_) { res.writeHead(403); res.end('forbidden'); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});
const listen = () => new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
const url = page => `http://127.0.0.1:${port}${page.startsWith('/') ? page : '/' + english.url + page}`;
const fail = message => { throw new Error(message); };

function topLevelInitScript(init) {
  return `if (window === window.top) { (${init.toString()})(); }`;
}

function mazeTurn(request) {
  const content = request.messages?.at(-1)?.content;
  if (typeof content !== 'string') fail('maze turn is missing its text map');
  const blocks = content.match(/(?:^|\n)#[^\n]*(?:\n#[^\n]*)+/g) || [];
  if (blocks.length !== 1) fail('maze turn must contain exactly one map');
  const rows = blocks[0].trim().split('\n');
  const map = rows.join('\n');
  if (rows.length < 3 || rows.some(row => row.length !== rows[0].length || !/^[#.@·G-]+$/.test(row)) ||
      !/^#+$/.test(rows[0]) || !/^#+$/.test(rows.at(-1)) ||
      rows.some(row => !row.startsWith('#') || !row.endsWith('#')) ||
      (map.match(/@/g) || []).length !== 1 || (map.match(/G/g) || []).length !== 1) {
    fail('maze turn has a missing or malformed rectangular map');
  }
  const trails = [...content.matchAll(/^Path travelled \(move into each cell\): (.+)$/gm)];
  if (trails.length !== 1) fail('maze turn must contain exactly one travelled path');
  const trail = trails[0][1];
  const allowed = request.tools?.[0]?.function?.parameters?.properties?.direction?.enum;
  if (!Array.isArray(allowed) || !allowed.length || new Set(allowed).size !== allowed.length ||
      allowed.some(letter => !/^[NSEW]$/.test(letter))) fail('maze turn has malformed allowed directions');
  // Count the delivered map, independently of the controller's cfg.max or error text.
  const budget = 2 * [...map].filter(cell => cell !== '#' && cell !== '\n').length;
  return { map, trail, allowed, budget };
}

function checkMazeBoundary(observation) {
  const {requests, choices, initialGrid, finalGrid, raw, log, text} = observation;
  if (!requests.length || choices.length !== requests.length) fail('maze boundary has no complete request evidence');
  const turns = requests.map(mazeTurn), first = turns[0];
  let result = null;
  try { result = JSON.parse(raw); } catch (_) {}
  const failure = text.match(/maze stopped after (\d+) decisions without reaching the goal/i);
  const summary = {
    result, expectedBudget: first.budget, requestCount: requests.length,
    rejectedChoiceVisible: /No move was executed\. Choose exactly one of:/i.test(log),
    failureVisible: !!failure && Number(failure[1]) === first.budget,
    falseSuccessVisible: /goal reached|solved|shortest-path recovery/i.test(text),
    unchangedState: !!initialGrid && initialGrid === finalGrid &&
      turns.every(turn => turn.map === first.map && turn.trail === first.trail),
    rejectedEveryChoice: turns.every((turn, index) => !turn.allowed.includes(choices[index])),
  };
  if (summary.result?.won || summary.requestCount !== summary.expectedBudget ||
      !summary.rejectedEveryChoice || !summary.unchangedState ||
      !summary.rejectedChoiceVisible || !summary.failureVisible || summary.falseSuccessVisible) {
    fail('maze repeated-choice boundary failed: ' + JSON.stringify(summary));
  }
  return summary;
}

function researchPlan(request) {
  const schema = request.response_format?.json_schema;
  const branches = [
    { source:'materials', target:'Retrieval-Augmented Generation (RAG)', goal:'Define RAG' },
    { source:'section', target:'overview', goal:'Explain how this course builds RAG' },
    { source:'materials', target:'AI Agents', goal:'Explain the agent loop' },
  ];
  const contract = schema?.schema?.properties?.branches;
  const targets = contract?.items?.properties?.target?.enum;
  if (schema?.name !== 'research_plan' || !Number.isInteger(contract?.minItems) ||
      !Number.isInteger(contract?.maxItems) || branches.length < contract.minItems ||
      branches.length > contract.maxItems || !Array.isArray(targets) ||
      branches.some(branch => !targets.includes(branch.target))) {
    fail('research fixture does not satisfy the delivered planner schema');
  }
  return branches;
}

function checkCronLifecycle(observation) {
  const {calls,historyReads,reads,delays,ownedJob,foreign,stateId,retained,socketsClosed,clearedAfterRun} = observation;
  const adds = calls.filter(call => call.method === 'cron.add');
  const removes = calls.filter(call => call.method === 'cron.remove');
  if (adds.length !== 1 || removes.length !== 1 || removes[0].params.id !== 'owned-cron-id' ||
      historyReads !== 2 || reads.length !== 1 || JSON.stringify(delays) !== '[5000]' ||
      ownedJob !== null || foreign?.id !== 'foreign-job' || stateId !== null || retained !== null ||
      !socketsClosed || !clearedAfterRun || calls.some(call => call.method === 'chat.send')) {
    fail('owned cron lifecycle failed: ' + JSON.stringify(observation));
  }
  return observation;
}

function courseExplorerPath() {
  const candidates = [
    path.posix.join('/', english.url, '_skill_explorer.js'),
    path.posix.join('/', english.url, '..', '_skill_explorer.js'),
  ];
  const found = candidates.find(candidate => fs.existsSync(safeJoin(root, candidate)));
  if (!found) fail(`missing course explorer script for ${english.url}`);
  return found;
}

async function installDeclinedConsent(page) {
  // The live SDK can reload after rejection and erase exercise fixtures.
  await page.route('https://cdn.cookielaw.org/scripttemplates/otSDKStub.js', route => route.fulfill({
    contentType: 'text/javascript', body: `
      const listeners = new Set();
      window.OneTrust = {
        IsAlertBoxClosed: () => true,
        OnConsentChanged: listener => listeners.add(listener),
        UpdateConsent() { throw new Error('Runtime audit keeps optional cookies disabled'); },
        RejectAll() {
          window.OnetrustActiveGroups = ',C0001,';
          window.OptanonActiveGroups = ',C0001,';
          for (const listener of listeners) listener();
          window.dispatchEvent(new Event('OneTrustGroupsUpdated'));
        },
      };
      window.OneTrust.RejectAll();
      window.dispatchEvent(new Event('bannerLoaded'));
    `,
  }));
  await page.route('https://images.nvidia.com/aem-dam/Solutions/ot-js/ot-custom.js', route => route.fulfill({
    contentType: 'text/javascript', body: '',
  }));
}

async function open(browser, pageName, init) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message || String(error)));
  await installDeclinedConsent(page);
  await page.route('https://activity-api.learn.nvidia.com/**', route => {
    activityRequests++;
    return route.fulfill({
      status: 503, contentType: 'application/json', body: '{"error":"audit service unavailable"}',
    });
  });
  if (init) await page.addInitScript({ content: topLevelInitScript(init) });
  const response = await page.goto(url(pageName), { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  if (!response?.ok()) fail(`course route failed: ${pageName} (${response?.status()})`);
  return { page, errors };
}

async function openLocale(browser, language, filename, init) {
  const opened = await open(browser, '/' + language.url + filename, init);
  const actual = await opened.page.locator('html').getAttribute('lang');
  if (actual !== language.locale) fail(`${language.code} ${filename}: html.lang ${actual} != ${language.locale}`);
  return opened;
}

(async () => {
  await listen();
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN || undefined,
  });
  const results = {};

  // Shared terminal/console: a failed socket settles once and leaves visible error state.
  {
    const { page, errors } = await open(browser, '01b-react.html');
    results.terminalFailure = await page.evaluate(async () => {
      const connection = await import('./scripts/_connection.js?terminal-audit=' + Date.now());
      const openshell = await import('./scripts/_openshell.js?terminal-audit=' + Date.now());
      const chat = await import('./scripts/_chat.js?terminal-audit=' + Date.now());
      connection.setOpenClawConnection({ rawUrl: 'https://terminal-audit.example.test', token: '', accessJwt: '' });
      const RealWebSocket = window.WebSocket;
      let closeCount = 0;
      class NeverOpeningSocket {
        close() { closeCount++; }
      }
      window.WebSocket = NeverOpeningSocket;
      let terminalError = null;
      const started = performance.now();
      try {
        await openshell.terminal('bash', { openMs: 20, totalMs: 80, idleMs: 10 });
      } catch (error) {
        terminalError = { name: error.name, code: error.code, message: error.message };
      }
      await new Promise(resolve => setTimeout(resolve, 100));
      window.WebSocket = RealWebSocket;

      const host = document.createElement('div');
      document.body.appendChild(host);
      chat.mountConsole(host, {
        onSubmit: async () => ({ status: 'error', message: 'synthetic command failure' }),
      });
      const input = host.querySelector('.da-in');
      input.value = 'fail';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 30));
      const state = host.querySelector('.da-console-state');
      return {
        terminalError,
        closeCount,
        elapsedMs: Math.round(performance.now() - started),
        consoleState: state.textContent,
        consoleClass: state.className,
      };
    });
    if (results.terminalFailure.terminalError?.code !== 'TERMINAL_OPEN_TIMEOUT' ||
        results.terminalFailure.terminalError?.name !== 'TerminalConnectionError' ||
        results.terminalFailure.closeCount !== 1 ||
        results.terminalFailure.consoleState !== 'synthetic command failure' ||
        !results.terminalFailure.consoleClass.includes('error')) {
      fail('terminal fail-once/error-state contract failed: ' + JSON.stringify(results.terminalFailure));
    }
    if (errors.length) fail('shared terminal browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // A cross-origin Cloudflare terminal opens one sender-bound direct route and gives it
  // the whole configured open window. The copied relay session is not placed in its URL.
  {
    const { page, errors } = await open(browser, '01b-react.html');
    results.terminalDirectRoute = await page.evaluate(async () => {
      const connection = await import('./scripts/_connection.js?terminal-relay-audit=' + Date.now());
      const openshell = await import('./scripts/_openshell.js?terminal-relay-audit=' + Date.now());
      connection.setOpenClawConnection({
        rawUrl: 'https://nemoclaw-terminal-audit.brevlab.com', token: 'test-token',
        accessProvider: 'cloudflare', accessSession: 'test-cf-session',
      });
      const RealWebSocket = window.WebSocket;
      const urls = [];
      // Open late in the configured window: a route that only receives a shortened
      // budget cannot settle in time, so the full-budget contract is observable.
      class LateOpeningSocket {
        constructor(url) {
          urls.push(url);
          setTimeout(() => this.onopen?.(), 60);
        }
        close() {}
        send() {}
      }
      window.WebSocket = LateOpeningSocket;
      let result = null, error = null;
      try {
        result = await openshell.terminal('bash', { openMs: 400, totalMs: 900, idleMs: 5 });
      } catch (caught) {
        error = caught.message;
      }
      window.WebSocket = RealWebSocket;
      return { urls, result, error };
    });
    if (results.terminalDirectRoute.urls.length !== 1 ||
        results.terminalDirectRoute.urls[0] !==
          'wss://nemoclaw-terminal-audit.brevlab.com/ws/terminal?cmd=bash' ||
        results.terminalDirectRoute.error || !results.terminalDirectRoute.result) {
      fail('terminal sender-bound direct route failed: ' + JSON.stringify(results.terminalDirectRoute));
    }
    if (errors.length) fail('terminal direct-route browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // 1b/1c: execute the shipped same-origin ESM boundary, not only a source grep.
  {
    const { page, errors } = await open(browser, '01b-react.html');
    results.agentBundle = await page.evaluate(async () => {
      const mod = await import('./vendor/langchain-1.4.7.esm.js?runtime-audit=' + Date.now());
      const chat = await import('./scripts/_chat.js?runtime-audit=' + Date.now());
      return {
        exports: ['ChatOpenAI', 'tool', 'createReactAgent', 'MemorySaver', 'z'].filter(name => typeof mod[name] !== 'undefined'),
        mountAgentChat: typeof chat.mountAgentChat,
        origin: location.origin,
      };
    });
    if (results.agentBundle.exports.length !== 5 || results.agentBundle.mountAgentChat !== 'function') {
      fail('same-origin agent bundle contract failed: ' + JSON.stringify(results.agentBundle));
    }
    await page.evaluate(() => {
      sessionStorage.setItem('nvapi', 'nvapi-runtime-audit');
      document.querySelectorAll('details.learning-block').forEach(item => { item.open = true; });
    });
    const artifactCards = page.locator('.rc-card');
    let artifactCard = null;
    for (let index = 0; index < await artifactCards.count(); index++) {
      const card = artifactCards.nth(index);
      const code = await card.locator('.rc-code').inputValue();
      if (code.includes('import(new URL("./vendor/langchain-1.4.7.esm.js", location.href).href)')) {
        artifactCard = card;
        break;
      }
    }
    if (!artifactCard) fail('1b authored LangChain artifact cell was not found');
    await artifactCard.locator('.rc-run').click();
    await page.waitForFunction(() => !/stop/i.test(document.querySelector('#cell-react-lab .rc-run')?.textContent || ''), null, { timeout: timeoutMs });
    const artifactOutput = await artifactCard.locator('.rc-out').innerText();
    if (/TypeError|ReferenceError|Failed to fetch dynamically imported module|^✗/m.test(artifactOutput) ||
        !await page.locator('#react-artifact .chatui').count()) {
      fail('1b authored LangChain artifact cell failed: ' + artifactOutput);
    }
    results.agentBundle.authoredArtifactCell = 'complete';
    if (errors.length) fail('1b browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // Course-wide model routes: one custom chat setup must persist its discovered model while
  // embeddings keep their independent hosted route.
  {
    const { page, errors } = await open(browser, '01a-loop.html');
    await page.locator('#key-panel .model-api-base-url').waitFor({ state: 'visible', timeout: timeoutMs });
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.setItem('nemoclaw_embedding_api_key_v1', 'nvapi-embedding-audit');
      window.__modelRequests = [];
      window.fetch = async (url, init = {}) => {
        const headers = Object.fromEntries(new Headers(init.headers || {}).entries());
        const record = { url: String(url), method: init.method || 'GET', credentials: init.credentials || '', headers, body: init.body || '' };
        window.__modelRequests.push(record);
        if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [
          { id: 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8' },
        ] }), { status: 200, headers: { 'content-type': 'application/json' } });
        if (String(url).endsWith('/chat/completions')) return new Response(JSON.stringify({
          choices: [{ message: { content: 'ready' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
        if (String(url).endsWith('/embeddings')) return new Response(JSON.stringify({
          data: [{ embedding: [1, 0, 0] }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
        return new Response('unexpected ' + url, { status: 500 });
      };
    });
    await page.locator('#key-panel .model-api-base-url').fill('https://sglang.example.test/v1');
    await page.locator('#key-panel .model-api-key').fill('test-model-key');
    await page.locator('#key-panel .btn').click();
    await page.locator('#key-panel .key-panel-saved').waitFor({ state: 'visible', timeout: timeoutMs });
    results.modelRoutes = await page.evaluate(async () => {
      const shared = await import('./scripts/_shared.js?route-audit=' + Date.now());
      const rag = await import('./scripts/_rag.js?route-audit=' + Date.now());
      await shared.chat({
        model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        messages: [{ role: 'user', content: 'route check' }],
        max_tokens: 8,
      });
      await rag.embed('route check');
      const defaultEmbedding = await shared.getEmbeddingConfig();
      shared.setEmbeddingApiBaseUrl('https://embedding.example.test/v1');
      shared.setEmbeddingModelId('embedding/provider-model');
      shared.setEmbeddingKey('test-embedding-key');
      await rag.embed('custom embedding route', { model: 'nvidia/nemotron-3.5-embed-1b' });
      let jupyterError = '';
      try { shared.normalizeModelApiBaseUrl('https://jupyter-example.brevlab.com/lab'); }
      catch (error) { jupyterError = error.message; }
      return {
        chat: await shared.getConfig(),
        embedding: defaultEmbedding,
        customEmbedding: await shared.getEmbeddingConfig(),
        jupyterError,
        requests: window.__modelRequests,
        saved: Object.fromEntries([
          'nemoclaw_model_api_base_url_v1', 'nemoclaw_model_id_v1',
          'nemoclaw_embedding_api_base_url_v1', 'nemoclaw_embedding_model_id_v1',
          'nemoclaw_embedding_api_key_v1', 'nvapi',
        ].map(key => [key, localStorage.getItem(key)])),
      };
    });
    const custom = results.modelRoutes.requests.filter(item => item.url.startsWith('https://sglang.example.test/v1'));
    const chats = custom.filter(item => item.url.endsWith('/chat/completions'));
    const embedding = results.modelRoutes.requests.find(item => item.url === 'https://integrate.api.nvidia.com/v1/embeddings');
    const customEmbedding = results.modelRoutes.requests.find(item => item.url === 'https://embedding.example.test/v1/embeddings');
    if (results.modelRoutes.chat.model !== 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8' ||
        results.modelRoutes.embedding.model !== 'nvidia/nemotron-3.5-embed-1b' ||
        results.modelRoutes.customEmbedding.model !== 'embedding/provider-model' ||
        !/Jupyter \/lab URL is not a model API/.test(results.modelRoutes.jupyterError) ||
        custom.some(item => item.credentials !== 'include' ||
          'x-billing-invoke-origin' in item.headers || retiredBillingHeader in item.headers) ||
        chats.some(item => JSON.parse(item.body).model !== 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8') ||
        !embedding || embedding.credentials !== 'same-origin' ||
        embedding.headers.authorization !== 'Bearer nvapi-embedding-audit' ||
        embedding.headers['x-billing-invoke-origin'] !== 'dli-nemoclaw-web' ||
        retiredBillingHeader in embedding.headers ||
        !customEmbedding || customEmbedding.credentials !== 'include' ||
        customEmbedding.headers.authorization !== 'Bearer test-embedding-key' ||
        JSON.parse(customEmbedding.body).model !== 'embedding/provider-model' ||
        'x-billing-invoke-origin' in customEmbedding.headers ||
        retiredBillingHeader in customEmbedding.headers) {
      fail('persistent model route handoff failed: ' + JSON.stringify(results.modelRoutes));
    }
    if (errors.length) fail('model route browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // Original 2b RAG route: exact model pin, vector shape, and semantic anchor.
  {
    const { page, errors } = await open(browser, '02b-rag.html');
    results.prebuiltRagIndex = await page.evaluate(async () => {
      const rag = await import('./scripts/_rag.js?prebuilt-index-audit=' + Date.now());
      const response = await fetch('./assets/rag_index.json');
      const index = await response.json();
      const query = index.queries.find(row => row.text === 'What is retrieval-augmented generation?');
      const ranked = index.docs
        .map(row => ({ text:row.text, score:rag.cosineSim(query.vec, row.vec) }))
        .sort((left, right) => right.score - left.score);
      return {
        status: response.status,
        model: index.model,
        dim: index.dim,
        docs: index.docs.length,
        queries: index.queries.length,
        shapesValid: [...index.docs, ...index.queries].every(row => row.vec.length === index.dim),
        topText: ranked[0]?.text || '',
        topScore: ranked[0]?.score ?? null,
      };
    });
    if (results.prebuiltRagIndex.status !== 200 ||
        results.prebuiltRagIndex.model !== 'nvidia/nemotron-3.5-embed-1b' ||
        results.prebuiltRagIndex.dim !== 2048 ||
        results.prebuiltRagIndex.docs !== 8 || results.prebuiltRagIndex.queries !== 6 ||
        !results.prebuiltRagIndex.shapesValid ||
        !results.prebuiltRagIndex.topText.startsWith('Retrieval-augmented generation embeds')) {
      fail('prebuilt RAG index browser contract failed: ' + JSON.stringify(results.prebuiltRagIndex));
    }
    if (errors.length) fail('prebuilt RAG index browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // Repeated invalid choices must fail visibly. The controller may constrain and explain the
  // next choice, but it must never replace the model with a hidden maze solver.
  {
    const init = () => {
      if (window.top !== window) return;
      localStorage.removeItem('nemoclaw_model_api_base_url_v1');
      localStorage.removeItem('nemoclaw_model_id_v1');
      sessionStorage.setItem('nvapi', 'nvapi-maze-audit');
      window.__mazeRequests = [];
      window.__mazeChoices = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init = {}) => {
        if (!String(input).endsWith('/chat/completions')) return originalFetch(input, init);
        const body = JSON.parse(String(init.body || '{}'));
        if (!window.__mazeRequests.length) {
          window.__mazeInitialGrid = document.querySelector('#cell-llm-maze .mgrid')?.innerHTML;
        }
        window.__mazeRequests.push(body);
        const allowed = body.tools?.[0]?.function?.parameters?.properties?.direction?.enum || [];
        const direction = [...'NSEW'].find(letter => !allowed.includes(letter)) || 'not-a-direction';
        window.__mazeChoices.push(direction);
        const id = 'maze-' + window.__mazeRequests.length;
        const frame = JSON.stringify({ choices: [{
          delta: { tool_calls: [{ index: 0, id, type: 'function', function: {
            name: 'choose_direction', arguments: JSON.stringify({direction}),
          } }] },
          finish_reason: 'tool_calls',
        }] });
        return new Response('data: ' + frame + '\n\ndata: [DONE]\n\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      };
    };
    const { page, errors } = await open(browser, '01a-loop.html', init);
    await page.evaluate(() => {
      const section = document.querySelector('#cell-llm-maze')?.closest('details.learning-block');
      if (section) section.open = true;
    });
    const run = page.locator('#cell-llm-maze .cf-btn-run');
    await run.waitFor({ state: 'visible', timeout: timeoutMs });
    await run.click();
    await page.waitForFunction(() => /Run all/i.test(document.querySelector('#cell-llm-maze .cf-btn-run')?.textContent || ''), null, { timeout: timeoutMs });
    const mazeObservation = await page.evaluate(() => {
      const root = document.querySelector('#cell-llm-maze');
      const raw = root?.querySelector('.cf-panel[data-id="run"] .cf-panel-output')?.innerText || '';
      const log = root?.querySelector('.cf-panel[data-id="run"] .cf-panel-log')?.innerText || '';
      const text = root?.innerText || '';
      return {
        raw, log, text,
        requests: window.__mazeRequests, choices: window.__mazeChoices,
        initialGrid: window.__mazeInitialGrid,
        finalGrid: root?.querySelector('.mgrid')?.innerHTML,
      };
    });
    results.mazeLoopBoundary = checkMazeBoundary(mazeObservation);
    if (errors.length) fail('maze repeated-choice browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // SKILL explorer: the explainer must reuse the course model registry instead of a private endpoint.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message || String(error)));
    await page.addInitScript({ content: topLevelInitScript(() => {
      localStorage.setItem('nemoclaw_model_api_base_url_v1', 'https://skill-model.example.test/v1');
      localStorage.setItem('nemoclaw_model_id_v1', 'model/skill-registry');
      sessionStorage.setItem('nvapi', 'test-model-key');
    }) });
    const fixtureUrl = `http://127.0.0.1:${port}/endpoint-registry-fixture.html`;
    const skillExplorerPath = courseExplorerPath();
    await page.route(fixtureUrl, route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta charset="utf-8"><title>Registry fixture</title></head><body>
        <div id="explorer"></div>
        <script type="application/json" id="explorer-config">{"title":"Registry fixture","files":[{"path":"${english.url}scripts/_shared.js","role":"fixture"}]}</script>
        <script src="${skillExplorerPath}"></script>
      </body></html>`,
    }));
    let request = null;
    await page.route('https://skill-model.example.test/**', async route => {
      const body = JSON.parse(route.request().postData() || '{}');
      request = {
        url: route.request().url(),
        headers: route.request().headers(),
        model: body.model,
        messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: 'registry-ok' } }] }),
      });
    });
    await page.goto(fixtureUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await page.locator('.sx-file').waitFor({ state: 'visible', timeout: timeoutMs });
    await page.locator('.sx-file').first().click();
    await page.locator('.sx-ask textarea').fill('Which registry is active?');
    await page.locator('.sx-ask .sx-send').click();
    await page.waitForFunction(() => {
      const text = document.querySelector('.sx-answer')?.textContent || '';
      return text && text !== 'thinking...';
    }, null, { timeout: 10000 }).catch(() => {});
    results.skillExplorer = { request, answer: await page.locator('.sx-answer').innerText(), errors };
    if (!request || request.url !== 'https://skill-model.example.test/v1/chat/completions' ||
        request.model !== 'model/skill-registry' || request.messageCount !== 2 ||
        request.headers.authorization !== 'Bearer test-model-key' ||
        'x-billing-invoke-origin' in request.headers || retiredBillingHeader in request.headers ||
        results.skillExplorer.answer !== 'registry-ok') {
      fail('SKILL explorer model registry handoff failed: ' + JSON.stringify(results.skillExplorer));
    }
    if (errors.length) fail('SKILL explorer browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // 2c: every authored vendor-import node must resolve from the lesson URL, not scripts/_canvas.js.
  {
    const { page, errors } = await open(browser, '02c-deep.html');
    await page.evaluate(() => document.querySelectorAll('details.learning-block').forEach(item => { item.open = true; }));
    const panels = page.locator('.cf-panel');
    let imports = 0;
    for (let index = 0; index < await panels.count(); index++) {
      const panel = panels.nth(index);
      const code = await panel.locator('.cf-panel-code').inputValue();
      if (!code.includes('import(new URL("./vendor/langchain-1.4.7.esm.js", location.href).href)')) continue;
      imports++;
      await panel.locator('.cf-panel-runone').click();
      await panel.locator('[data-results-meta].ok').waitFor({ state: 'attached', timeout: timeoutMs });
      const output = await panel.innerText();
      if (/TypeError|ReferenceError|Failed to fetch dynamically imported module|✗ stopped:/m.test(output)) {
        fail('2c authored LangChain import cell failed: ' + output);
      }
    }
    if (imports !== 3) fail('2c authored LangChain import coverage expected 3 cells, found ' + imports);
    results.agentBundle.deepImportCells = imports;
    if (errors.length) fail('2c browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // 2c: exercise admission and recovery through the real research board and model transport.
  {
    const repeated = 'Basedellsellsellsellsellsellsellsellsellsellsell';
    const evidence = 'RAG grounds a model response in retrieved evidence.';
    const sibling = 'The course moves from model calls through retrieval and agent coordination.';
    const secondSibling = 'An agent loop observes its state, chooses an action, and checks the result.';
    const scenarios = [
      { name:'recovery', replies:[repeated, evidence], calls:2, failed:0 },
      { name:'novel-token-recovery', replies:['証拠'.repeat(8), evidence], calls:2, failed:0 },
      { name:'second-repetitive-failure', replies:[repeated, repeated], calls:2, failed:1 },
      { name:'empty-response', replies:[''], calls:1, failed:1 },
      { name:'empty-retry', replies:[repeated, ''], calls:2, failed:1 },
      { name:'all-workers-failed', replies:[repeated, repeated], calls:2, failed:3, allFailed:true },
      { name:'partial-evidence', replies:[evidence + ' Coverage gap: evaluation details are missing.'], calls:1, failed:0, gap:1 },
      { name:'readable-repeated-labels', replies:['Repeated source labels remain readable: RAG, RAG, RAG, RAG, RAG, RAG.'], calls:1, failed:0 },
    ];
    const failures = [];
    results.deepResearch = {};
    const cases = locales.flatMap(language => scenarios
      .filter(scenario => language.code === 'en' || ['recovery', 'second-repetitive-failure', 'all-workers-failed'].includes(scenario.name))
      .map(scenario => ({ ...scenario, language })));
    for (const scenario of cases) {
      const { page, errors } = await openLocale(browser, scenario.language, '02c-deep.html', () => {
        sessionStorage.setItem('nvapi', 'nvapi-deep-audit');
        window.activitySignals = [];
        window.addEventListener('nemoclaw:chat-completed', event => {
          if (event.detail?.containerId === 'deep-artifact') window.activitySignals.push(event.detail);
        });
      });
      const workerCalls = [[], [], []];
      let requests = 0, synthesisInput = null, plannedBranches = [];
      try {
        if (scenario.allFailed) await page.setViewportSize({ width:390, height:844 });
        await page.route('**/chat/completions', async route => {
          requests++;
          const body = JSON.parse(route.request().postData() || '{}');
          const user = body.messages?.[1]?.content || '';
          let content;
          const worker = plannedBranches.findIndex(branch => user.startsWith('GOAL: ' + branch.goal + '\n'));
          if (body.response_format) {
            plannedBranches = researchPlan(body);
            content = JSON.stringify({ branches: plannedBranches });
          } else if (worker >= 0) {
            workerCalls[worker].push(body);
            content = worker === 0
              ? scenario.replies[Math.min(workerCalls[worker].length - 1, scenario.replies.length - 1)]
              : scenario.allFailed ? repeated : worker === 1 ? sibling : secondSibling;
          } else {
            synthesisInput = user;
            content = scenario.failed
              ? 'This course builds coordinated agents [1]. Agent loops choose actions [3]. The other branch did not return usable evidence.'
              : 'RAG uses retrieved evidence [2], and this course builds it into coordinated agents [1]. Agent loops choose actions [3].';
          }
          const frame = JSON.stringify({ choices:[{ delta:{ content }, finish_reason:null }] });
          const done = JSON.stringify({ choices:[{ delta:{}, finish_reason:'stop' }], usage:{ prompt_tokens:1, completion_tokens:1 } });
          await route.fulfill({
            status:200, contentType:'text/event-stream',
            body:`data: ${frame}\n\ndata: ${done}\n\ndata: [DONE]\n\n`,
          });
        });
        await page.locator('#deep-artifact .chatui-text').fill('What is RAG, and how does this course build it?');
        await page.locator('#deep-artifact .chatui-send').click();
        await page.waitForFunction(() => {
          const board = document.querySelector('.research-board');
          return ['complete', 'failed'].includes(board?.dataset.state) || window.activitySignals.length;
        }, null, { timeout:timeoutMs });
        await page.waitForFunction(() => window.activitySignals.length === 1, null, { timeout:timeoutMs });
        const activity = await page.evaluate(() => window.activitySignals[0]);
        if (!await page.locator('.research-board').count()) fail('research stopped before admitting the plan: ' + await page.locator('#deep-artifact').innerText());
        if (activity.successCount !== (scenario.allFailed ? 0 : 1)) {
          fail('activity success did not match admitted research evidence: ' + JSON.stringify(activity));
        }
        const transcript = await page.locator('#deep-artifact').innerText();
        const failed = await page.locator('.research-thread.failed').count();
        const gaps = await page.locator('.research-thread.gap').count();
        const expectedSiblingCalls = scenario.allFailed ? 2 : 1;
        const expectedRequests = 1 + scenario.calls + 2 * expectedSiblingCalls + (scenario.allFailed ? 0 : 1);
        if (requests !== expectedRequests || workerCalls[0].length !== scenario.calls ||
            workerCalls.slice(1).some(calls => calls.length !== expectedSiblingCalls) ||
            failed !== scenario.failed || gaps !== (scenario.gap || 0)) {
          fail(JSON.stringify({ requests, expectedRequests, workerCalls:workerCalls.map(calls => calls.length), failed, gaps }));
        }
        for (const calls of workerCalls) {
          if (calls.length === 2) {
            const { temperature, ...retry } = calls[1];
            const { temperature: initialTemperature, ...initial } = calls[0];
            if (temperature !== 0 || JSON.stringify(retry) !== JSON.stringify(initial)) fail('retry changed its task or exceeded the temperature contract');
          }
        }
        if (/sellsellsell|証拠証拠証拠|\(no finding\)/i.test(transcript) ||
            (synthesisInput && /sellsellsell|証拠証拠証拠|branch failed|\(no finding\)/i.test(synthesisInput))) {
          fail('unusable worker output entered the transcript or synthesis corpus');
        }
        if (scenario.allFailed) {
          if (synthesisInput !== null || await page.locator('.research-board').getAttribute('data-state') !== 'failed') {
            fail('all-failed run attempted synthesis or failed to report failure');
          }
        } else {
          const renderedGoals = await page.locator('.research-thread h3').allTextContents();
          if (renderedGoals.length !== plannedBranches.length ||
              new Set(renderedGoals).size !== plannedBranches.length ||
              plannedBranches.some(branch => !renderedGoals.includes(branch.goal))) fail('research worker coverage differs from the plan');
          const citations = plannedBranches.map(branch => '[' + (renderedGoals.indexOf(branch.goal) + 1) + ']');
          if (!synthesisInput?.includes(sibling) || !synthesisInput.includes(secondSibling) ||
              !synthesisInput.includes(citations[1]) || !synthesisInput.includes(citations[2])) {
            fail('surviving evidence lost its stable worker citation');
          }
          if (scenario.failed && (synthesisInput.includes(citations[0]) || !synthesisInput.includes('UNAVAILABLE BRANCHES'))) {
            fail('failed branch remained citable or its coverage limitation disappeared');
          }
        }
        if (!scenario.failed && !synthesisInput.includes(scenario.replies.at(-1))) fail('usable or partial evidence was discarded');
        if (errors.length) fail('browser errors: ' + JSON.stringify(errors));
        results.deepResearch[scenario.language.code + ':' + scenario.name] = { requests, workerCalls:workerCalls.map(calls => calls.length), failed, gaps, synthesized:synthesisInput !== null };
      } catch (error) {
        failures.push(scenario.language.code + ':' + scenario.name + ': ' + error.message);
      } finally {
        await page.close();
      }
    }
    if (failures.length) fail('2c research admission failures: ' + JSON.stringify(failures));
  }

  // 3a: model and OpenClaw registrations stay distinct. The learner-facing connection
  // audit owns exactly Base URL and Access session; provider, token, and transport stay derived.
  {
    const { page, errors } = await open(browser, '03a-kickstart.html', () => {
      try {
        if (window.top !== window) return;
        localStorage.setItem('nemoclaw_model_api_base_url_v1', 'https://model-runtime-audit.brevlab.com/v1');
        localStorage.setItem('nemoclaw_model_id_v1', 'model/runtime-audit');
        sessionStorage.setItem('nvapi', 'test-model-key');
        localStorage.setItem('nemoclaw_clawrawurl', 'https://nemoclaw-runtime-audit.brevlab.com');
      } catch (_) {}
    });
    await page.locator('#probe-claw .claw-connection-audit').waitFor({ state: 'visible', timeout: timeoutMs });
    results.probe = await page.evaluate(() => {
      const root = document.querySelector('#probe-claw .claw-connection-audit');
      const modelUrl = document.querySelector('#probe-llm .claw-url');
      const launchableUrl = root?.querySelector('.claw-url');
      const accessSession = root?.querySelector('.claw-access-session');
      const registered = {
        model: modelUrl?.value,
        launchable: launchableUrl?.value,
        modelReadOnly: !!modelUrl?.readOnly,
        modelSourceVisible: (document.querySelector('#model-route-settings')?.textContent || '').includes('https://model-runtime-audit.brevlab.com/v1'),
      };
      launchableUrl.value = 'https://nemoclaw-launchable.brevlab.com/chat?session=main#ignored';
      launchableUrl.dispatchEvent(new Event('input', { bubbles: true }));
      accessSession.value = 'synthetic-access-value';
      accessSession.dispatchEvent(new Event('input', { bubbles: true }));
      return {
        visible: !!root,
        registered,
        editableFields: root?.querySelectorAll('input').length || 0,
        advancedFields: root?.querySelectorAll(
          '.claw-token,.claw-access-provider,.claw-ws-relay-enabled,.claw-help-mark'
        ).length || 0,
        steps: Array.from(root?.querySelectorAll('.claw-audit-step') || [])
          .map(step => step.querySelector('code')?.textContent || ''),
        url: localStorage.getItem('nemoclaw_clawrawurl'),
        token: sessionStorage.getItem('nemoclaw_clawtoken'),
        access: sessionStorage.getItem('nemoclaw_openclaw_access_session_v1'),
        persistentAccess: localStorage.getItem('nemoclaw_openclaw_access_session_v1'),
      };
    });
    if (!results.probe.visible || results.probe.editableFields !== 2 ||
        results.probe.advancedFields !== 0 ||
        JSON.stringify(results.probe.steps) !== JSON.stringify(['/api/agent', '/cli/gateway', '/ws/terminal', '/healthz']) ||
        results.probe.registered.model !== 'https://model-runtime-audit.brevlab.com/v1' ||
        results.probe.registered.launchable !== 'https://nemoclaw-runtime-audit.brevlab.com' ||
        !results.probe.registered.modelReadOnly || !results.probe.registered.modelSourceVisible ||
        results.probe.url !== 'https://nemoclaw-launchable.brevlab.com' ||
        results.probe.token !== null ||
        results.probe.access !== 'synthetic-access-value' ||
        results.probe.persistentAccess !== null) {
      fail('probe handoff failed: ' + JSON.stringify(results.probe));
    }
    if (errors.length) fail('3a browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // Execute each delivered one-shot controller with only Gateway and file transport faked.
  // A completed history entry alone is insufficient: require readback and owned-job cleanup.
  results.cron = {};
  for (const language of locales) {
    const { page, errors } = await openLocale(browser, language, '03c-always-on.html');
    await page.locator('#probe-cron .cf-panel-code').first().waitFor({ state: 'attached', timeout: timeoutMs });
    const observation = await page.evaluate(async () => {
      const code = id => document.querySelector('#probe-cron .cf-panel[data-id="' + id + '"] .cf-panel-code')?.value;
      const runCode = code('cr-run'), removeCode = code('cr-rm');
      if (!runCode || !removeCode) throw new Error('owned cron run/recovery cells were not mounted');
      const shared = await import('./scripts/_shared.js');
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      const calls = [], sockets = [], reads = [], delays = [];
      const state = {}, owner = 'https://cron-audit.example.test';
      const storageKey = 'module3-owned-cron:' + owner;
      let ownedJob = null, historyReads = 0;
      const foreign = {id:'foreign-job', name:'unrelated'};
      const gateway = async (method, params = {}) => {
        calls.push({method, params});
        if (method === 'connect') return {server:{version:'fixture'},auth:{scopes:params.scopes}};
        if (method === 'cron.add') {
          if ('id' in params || !params.name || params.schedule?.kind !== 'at' ||
              !Number.isFinite(Date.parse(params.schedule.at)) || Date.parse(params.schedule.at) <= Date.now() ||
              params.deleteAfterRun !== true || params.sessionTarget !== 'isolated' || params.wakeMode !== 'now' ||
              params.payload?.kind !== 'agentTurn' || !params.payload.message?.includes(state.cronFile) ||
              !params.payload.message.includes(state.cronReference)) throw new Error('invalid one-shot cron payload');
          ownedJob = {id:'owned-cron-id', name:params.name};
          return ownedJob;
        }
        if (method === 'cron.runs') {
          if (params.id !== ownedJob?.id) throw new Error('history did not use the owned server id');
          return {entries:++historyReads === 1 ? [] : [{status:'ok',runId:'scheduled-run'}]};
        }
        if (method === 'cron.remove') {
          if (params.id !== ownedJob?.id || sockets.at(-1).readyState !== 1) throw new Error('cleanup lost owned id or live transport');
          ownedJob = null;
          return {removed:true};
        }
        if (method === 'cron.list') return {jobs:ownedJob ? [ownedJob,foreign] : [foreign]};
        throw new Error('unexpected cron fixture method: ' + method);
      };
      const RealWebSocket = window.WebSocket;
      class GatewaySocket {
        constructor() {
          this.readyState = 1; sockets.push(this);
          queueMicrotask(() => this.onmessage?.({data:JSON.stringify({type:'event',event:'connect.challenge',payload:{nonce:'fixture'}})}));
        }
        send(raw) {
          const request = JSON.parse(raw);
          gateway(request.method, request.params).then(payload => {
            this.onmessage?.({data:JSON.stringify({type:'res',id:request.id,ok:true,payload})});
          }, error => {
            this.onmessage?.({data:JSON.stringify({type:'res',id:request.id,ok:false,error:{message:error.message}})});
          });
        }
        close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({code:1000}); }
      }
      const controller = new AbortController();
      const log = () => ({textContent:'',setAttribute(){}});
      log.details = log;
      shared.setOpenClawConnection({rawUrl:owner,token:'fixture-only-token',accessSession:''});
      const helpers = {...shared, log, signal:controller.signal,
        refreshOpenClawGatewayToken:async () => ({token:'fixture-only-token'}),
        delay:async (ms, signal) => {
          if (signal !== controller.signal) throw new Error('poll delay lost Stop signal');
          delays.push(ms);
        },
        sandboxExec:async (command, {signal} = {}) => {
          if (signal !== controller.signal || historyReads !== 2) throw new Error('file read lost signal or preceded completed run');
          if (command === "printf %s 'DLI-ARG a b-END'")
            return {exitCode:0,completion:'exit',output:"'DLI-ARGab-END'"};
          const wrapped = /^python3 -c __import__\('os'\)\.execl\('\/bin\/sh','sh','-c',__import__\('base64'\)\.b64decode\('([A-Za-z0-9+/=]*)'\)\.decode\('utf-8'\)\)$/.exec(command);
          if (!wrapped) throw new Error('readback lost its encoded sandbox command');
          command = new TextDecoder().decode(Uint8Array.from(atob(wrapped[1]), character => character.charCodeAt(0)));
          const file = command.match(/base64 < '([^']+)'/)?.[1];
          if (file !== state.cronFile) throw new Error('readback did not inspect the scheduled file');
          reads.push(file);
          return {exitCode:0,completion:'exit',output:'\x1e'+btoa(state.cronReference+'\n')+'\x1f'};
        },
      };
      window.WebSocket = GatewaySocket;
      try {
        await new AsyncFunction('helpers','state',runCode)(helpers,state);
        const clearedAfterRun = state.demoCronId == null && sessionStorage.getItem(storageKey) === null && ownedJob === null;
        await new AsyncFunction('helpers','state',removeCode)(helpers,state);
        return {calls,historyReads,reads,delays,ownedJob,foreign,clearedAfterRun,stateId:state.demoCronId ?? null,
          retained:sessionStorage.getItem(storageKey),socketsClosed:sockets.length > 0 && sockets.every(socket=>socket.readyState === 3)};
      } finally {
        window.WebSocket = RealWebSocket;
        sockets.forEach(socket=>socket.close());
        sessionStorage.removeItem(storageKey);
        shared.setOpenClawConnection({rawUrl:'',token:'',accessSession:''});
      }
    });
    results.cron[language.code] = checkCronLifecycle(observation);
    if (errors.length) fail(language.code + ' cron browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // 4a: fake only the terminal transport; run the real cell, vendored parser, and Predict node.
  {
    const init = () => {
      try {
        if (window.top !== window) return;
        localStorage.setItem('nemoclaw_clawrawurl', 'https://launchable.example.test');
      } catch (_) { return; }
      window.__policyCommands = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        if (String(input).endsWith('/api/agent')) return new Response(JSON.stringify({agent:{name:'policy-audit-agent'}}), {
          status:200, headers:{'content-type':'application/json'},
        });
        return originalFetch(input, options);
      };
      const transcript = [
        'Version: 2',
        'Status: Effective',
        'Source: sandbox',
        '---',
        'version: 1',
        'filesystem_policy:',
        '  include_workdir: true',
        '  read_only: ["/usr"]',
        '  read_write: ["/tmp"]',
        'landlock:',
        '  compatibility: best_effort',
        'process:',
        '  run_as_user: sandbox',
        '  run_as_group: sandbox',
        'network_policies:',
        '  nvidia:',
        '    endpoints:',
        '      - host: integrate.api.nvidia.com',
        '        port: 443',
        '        rules:',
        '          - allow: { method: GET, path: /v1/models }',
        '    binaries:',
        '      - path: /usr/local/bin/openclaw',
      ].join('\n');
      class FakeWebSocket {
        static OPEN = 1;
        constructor(url) {
          let wrapped = new URL(url).searchParams.get('cmd') || '';
          const argumentProbe = wrapped === "printf %s 'DLI-ARG a b-END'";
          if (wrapped.startsWith('python3 -c ')) {
            const encoded = /^python3 -c __import__\('os'\)\.execl\('\/bin\/sh','sh','-c',__import__\('base64'\)\.b64decode\('([A-Za-z0-9+/=]*)'\)\.decode\('utf-8'\)\)$/.exec(wrapped);
            if (!encoded) throw new Error('policy fixture received malformed encoded transport');
            wrapped = new TextDecoder().decode(Uint8Array.from(atob(encoded[1]), character => character.charCodeAt(0)));
          }
          const command = wrapped.match(/openshell policy get policy-audit-agent --full/)?.[0];
          const stdoutMarker = wrapped.match(/__DLI_OPENSHELL_POLICY_STDOUT_END_[A-Za-z0-9_-]+__/)?.[0];
          const stderrMarker = wrapped.match(/__DLI_OPENSHELL_POLICY_STDERR_END_[A-Za-z0-9_-]+__/)?.[0];
          if (!argumentProbe && (!command || !stdoutMarker || !stderrMarker)) throw new Error('policy fixture received unframed transport command');
          if (!argumentProbe) window.__policyCommands.push(command);
          this.readyState = 0;
          setTimeout(() => {
            this.readyState = 1;
            this.onopen?.();
            setTimeout(() => {
              // Model stdout and stderr separately in the legacy one-stream
              // transport. The policy parser must see both generated boundaries.
              this.onmessage?.({ data: JSON.stringify({ data: argumentProbe ? "'DLI-ARGab-END'" : transcript + '\n' + stdoutMarker
                + '\nConnection to 172.18.0.1 closed.\n' + stderrMarker + '\n' }) });
              this.onmessage?.({ data: JSON.stringify({ type: 'exit', code: 0 }) });
              this.readyState = 3;
              this.onclose?.();
            }, 10);
          }, 0);
        }
        send() {}
        close() { this.readyState = 3; }
      }
      window.WebSocket = FakeWebSocket;
    };
    const { page, errors } = await open(browser, '04a-safety.html', init);
    await page.locator('#cell-live-policy .rc-run').waitFor({ state: 'visible', timeout: timeoutMs });
    await page.locator('#cell-live-policy .rc-run').click();
    await page.waitForFunction(() => !!window.__SBX_POLICY, null, { timeout: timeoutMs });
    await page.locator('#cell-predict-confirm .cf-panel[data-id="predict"] .cf-panel-runone').click();
    await page.waitForFunction(() => /predicted:/i.test(document.querySelector('#cell-predict-confirm .cf-panel[data-id="predict"]')?.textContent || ''), null, { timeout: timeoutMs });
    results.policy = await page.evaluate(() => ({
      networks: Object.keys(window.__SBX_POLICY?.network_policies || {}),
      owner: window.__SBX_POLICY_OWNER, agent: window.__SBX_POLICY_AGENT, commands: window.__policyCommands,
      liveText: document.querySelector('#cell-live-policy .rc-out')?.textContent || '',
      predictText: document.querySelector('#cell-predict-confirm .cf-panel[data-id="predict"] .cf-panel-log')?.textContent || '',
    }));
    if (!results.policy.networks.includes('nvidia') || !/predicted:/i.test(results.policy.predictText) ||
        results.policy.owner !== 'https://launchable.example.test' || results.policy.agent !== 'policy-audit-agent' ||
        JSON.stringify(results.policy.commands) !== '["openshell policy get policy-audit-agent --full"]' ||
        /Run the .*live policy.*first/i.test(results.policy.predictText) ||
        /Could not parse the live policy/i.test(results.policy.liveText)) {
      fail('policy state handoff failed: ' + JSON.stringify(results.policy));
    }
    if (errors.length) fail('4a browser errors: ' + JSON.stringify(errors));
    await page.close();
  }

  // Every published locale must retain its declared language and shared runtime contracts.
  results.locales = {};
  const translatedGuidance = {
    pt: [/URL base[\s\S]*Sessão de acesso[\s\S]*Testar conexão/i, /Não foi possível interpretar/],
    es: [/URL base[\s\S]*Sesión de acceso[\s\S]*Probar conexión/i, /No se pudo interpretar/],
  };
  for (const language of locales) {
    const locale = language.code;
    const [connectionPattern, policyPattern] = translatedGuidance[locale] || [];
    const kickstart = await openLocale(browser, language, '03a-kickstart.html');
    await kickstart.page.locator('#probe-claw .claw-connection-audit').waitFor({ state: 'visible', timeout: timeoutMs });
    const connectionReady = await kickstart.page.evaluate(async () => {
      const connection = await import(new URL('./scripts/_connection.js', location.href));
      const widget = document.querySelector('#probe-claw .claw-connection-audit');
      return typeof connection.setOpenClawConnection === 'function' &&
        !!widget.querySelector('.claw-url') && !!widget.querySelector('.claw-access-session');
    });
    const connectionText = await kickstart.page.locator('#probe-claw .claw-connection-audit').innerText();
    if (!connectionReady || (connectionPattern && !connectionPattern.test(connectionText))) {
      fail(`${locale} connection audit was de-localized: ${connectionText}`);
    }
    if (kickstart.errors.length) fail(`${locale} 3a browser errors: ${JSON.stringify(kickstart.errors)}`);
    await kickstart.page.close();

    const safety = await openLocale(browser, language, '04a-safety.html');
    await safety.page.locator('#cell-live-policy .rc-code').waitFor({ state: 'attached', timeout: timeoutMs });
    const policyCode = await safety.page.locator('#cell-live-policy .rc-code').inputValue();
    if ((policyPattern && !policyPattern.test(policyCode)) || !policyCode.includes('p.parseError')) {
      fail(`${locale} policy failure guidance lost translation or parser detail`);
    }
    if (safety.errors.length) fail(`${locale} 4a browser errors: ${JSON.stringify(safety.errors)}`);
    await safety.page.close();
    results.locales[locale] = { htmlLang: language.locale, route: language.url, connectionReady: true,
      cronContract: true, policyContract: true, translatedGuidanceChecked: !!connectionPattern };
  }

  if (activityRequests) fail(`Activity API received ${activityRequests} requests without consent`);
  results.activityRequests = activityRequests;
  await browser.close();
  server.close();
  console.log(JSON.stringify({ ok: true, root, results }, null, 2));
})().catch(error => {
  try { server.close(); } catch (_) {}
  console.error(error && error.stack || String(error));
  process.exit(1);
});
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Validate course runtime integration handoffs in Chromium")
    parser.add_argument("--site-root", default="web", help="source or built site root")
    parser.add_argument("--timeout-ms", type=int, default=120000)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    site_arg = Path(args.site_root)
    site_root = site_arg.resolve() if site_arg.is_absolute() else (ROOT / site_arg).resolve()
    if not site_root.exists():
        print(f"runtime_integration_browser_audit: FAIL\n  - site root missing: {site_root}")
        return 1
    try:
        locales = discover_artifact_locales(site_root)
    except (OSError, ValueError) as error:
        print(f"runtime_integration_browser_audit: FAIL\n  - {error}")
        return 1
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as handle:
        handle.write(RUNTIME_JS)
        script = Path(handle.name)
    try:
        proc = run_node(
            script,
            env=environment(SITE_ROOT=site_root, AUDIT_TIMEOUT_MS=str(args.timeout_ms),
                            ARTIFACT_LOCALES=json.dumps(locales)),
            timeout=args.timeout_ms / 1000 + 60,
        )
    except BrowserRuntimeError as error:
        print(f"runtime_integration_browser_audit: FAIL\n  - {error}")
        return 1
    except subprocess.TimeoutExpired as error:
        print(f"runtime_integration_browser_audit: FAIL\n  - timed out after {error.timeout}s")
        if error.stdout:
            print(error.stdout)
        return 1
    finally:
        script.unlink(missing_ok=True)
    print(proc.stdout.rstrip())
    print("runtime_integration_browser_audit: " + ("OK" if proc.returncode == 0 else "FAIL"))
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(main())
