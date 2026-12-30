// Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { BADGE_NAME_LIMIT, EARLIER_COMPLETION_UNTIL, createBadgeRecord, fromDay, toDay } from '../../web/activity/_badge_record.js';
import * as localeRuntime from '../../web/nemoclaw/scripts/_locale.js';

const IDS = JSON.parse(fs.readFileSync('web/activity/activity_milestones.json', 'utf8')).milestones.map(({ id }) => id);
const BADGE_KEY = 'dli_activity:nemoclaw:badge:v1';
// The key and shape that course versions without a badge already write to sessionStorage.
const EVIDENCE_KEY = 'dli_activity:nemoclaw:evidence:v1:1';
const evidenceFor = ids => JSON.stringify(Object.fromEntries(ids.map(id => [`milestone:${id}`, true])));

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), values };
}

const noon = day => new Date(`${day}T12:00:00`);
const record = (storageTarget, { ids = ['a', 'b'], day = '2026-12-29' } = {}) => createBadgeRecord({
  milestoneIds: ids, windowTarget: null, storageTarget, now: () => noon(day),
});

test('a badge is earned by every configured exercise and by nothing less', () => {
  const badge = record(memoryStorage());
  assert.equal(badge.issue({ name: 'Ada' }), false, 'a name alone earns nothing');
  assert.equal(badge.recordMilestones([{ id: 'a' }, { id: 'unknown' }]), true);
  assert.deepEqual([...badge.snapshot().completed], ['a']);
  assert.equal(badge.snapshot().earnedOn, null);
  assert.equal(badge.issue({ name: 'Ada' }), false);
  assert.equal(badge.recordMilestones([{ id: 'a' }]), false, 'a repeated success changes nothing');
  badge.recordMilestones([{ id: 'b' }]);
  assert.equal(badge.snapshot().earnedOn, '2026-12-29');
  assert.equal(badge.snapshot().issued, false);
  assert.equal(badge.issue({ name: '  Ada \n Lovelace ' }), true);
  assert.equal(badge.snapshot().name, 'Ada Lovelace');
  assert.equal(badge.snapshot().issued, true);
  assert.equal(createBadgeRecord({ milestoneIds: [], windowTarget: null, storageTarget: null }).snapshot().earnedOn, null);
});

test('completions outlive the tab, keep their dates, and survive a later milestone', () => {
  const storage = memoryStorage();
  record(storage, { day: '2026-12-20' }).recordMilestones([{ id: 'a' }]);
  record(storage, { day: '2026-12-22' }).recordMilestones([{ id: 'b', completedAt: '2026-12-21T12:00:00' }]);
  assert.equal(record(storage).snapshot().earnedOn, '2026-12-21', 'the last completion sets the date');
  const grown = record(storage, { ids: ['a', 'b', 'c'] });
  assert.equal(grown.snapshot().earnedOn, '2026-12-21');
  assert.deepEqual([...grown.snapshot().completed], ['a', 'b']);
});

test('a reported finish takes the day the badge is created, never a day the learner chose', () => {
  const storage = memoryStorage();
  const badge = record(storage);
  const today = '2026-12-29';
  assert.equal(badge.issue({ name: '   ', finishedEarlier: true }), false);
  assert.equal(badge.issue({ name: 'Ada', finishedEarlier: true, completedOn: '2026-01-05', reportedOn: '2026-01-05' }), true);
  assert.deepEqual([badge.snapshot().earnedOn, badge.snapshot().reportedOn], [null, today]);
  // Editing the name keeps the day, even after the option for earlier versions ends.
  const later = record(storage, { day: '2027-06-01' });
  assert.equal(later.issue({ name: 'Grace' }), true);
  assert.deepEqual([later.snapshot().name, later.snapshot().reportedOn], ['Grace', today]);
  badge.recordMilestones([{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual([badge.snapshot().earnedOn, badge.snapshot().reportedOn], [today, null], 'recorded exercises replace the report');
  // The option covers only course versions that kept no record.
  const lastDay = record(memoryStorage(), { day: EARLIER_COMPLETION_UNTIL });
  assert.equal(lastDay.acceptsEarlierCompletion(), true);
  assert.equal(lastDay.issue({ name: 'Ada', finishedEarlier: true }), true);
  const closed = record(memoryStorage(), { day: '2027-02-01' });
  assert.equal(closed.acceptsEarlierCompletion(), false);
  assert.equal(closed.issue({ name: 'Ada', finishedEarlier: true }), false);
});

test('removing a badge deletes the name and report but not completed exercises', () => {
  const storage = memoryStorage();
  const badge = record(storage);
  badge.issue({ name: 'Ada', finishedEarlier: true });
  badge.recordMilestones([{ id: 'a' }]);
  badge.remove();
  assert.equal(storage.values.get(BADGE_KEY).includes('Ada'), false);
  assert.deepEqual([badge.snapshot().issued, badge.snapshot().reportedOn, badge.snapshot().completed.length], [false, null, 1]);
});

test('damaged, blocked, and oversized values never break the course', () => {
  for (const raw of ['{', 'null', '[]', '"text"', '{"milestones":[1],"earnedOn":"soon","name":7}', '{"milestones":{"a":"2026-13-01"}}']) {
    const state = record(memoryStorage({ [BADGE_KEY]: raw })).snapshot();
    assert.deepEqual([state.completed.length, state.earnedOn, state.name, state.issued], [0, null, '', false], raw);
  }
  const blocked = record({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
  blocked.recordMilestones([{ id: 'a' }, { id: 'b' }]);
  assert.equal(blocked.issue({ name: '😀'.repeat(200) }), true, 'the badge still works for this page');
  assert.equal([...blocked.snapshot().name].length, BADGE_NAME_LIMIT);
  const windowTarget = new EventTarget();
  Object.defineProperty(windowTarget, 'localStorage', { get() { throw new Error('denied'); } });
  assert.equal(createBadgeRecord({ milestoneIds: ['a'], windowTarget }).recordMilestones([{ id: 'a' }]), true);
  assert.equal(toDay('not a date'), null);
  assert.equal(fromDay('2026-02-29'), null);
});

test('another tab of the course updates an open badge', () => {
  const storage = memoryStorage();
  const windowTarget = new EventTarget();
  const open = createBadgeRecord({ milestoneIds: ['a'], windowTarget, storageTarget: storage, now: () => noon('2026-12-29') });
  const seen = [];
  const stop = open.subscribe(state => seen.push(state.earnedOn));
  record(storage, { ids: ['a'] }).recordMilestones([{ id: 'a' }]);
  windowTarget.dispatchEvent(Object.assign(new Event('storage'), { key: 'unrelated' }));
  windowTarget.dispatchEvent(Object.assign(new Event('storage'), { key: BADGE_KEY }));
  assert.deepEqual(seen, [null, '2026-12-29']);
  stop();
});

// Every literal inside a text(...) call, so new badge wording joins this check without a list.
function displayedText(file) {
  const source = fs.readFileSync(file, 'utf8');
  const literals = new Set([...source.matchAll(/^const [A-Z_]*TITLE = "(.+)";$/gm)].map(match => match[1]));
  for (const { index } of source.matchAll(/\btext\(/g)) {
    let depth = 0;
    let end = index + 4;
    do {
      if (source[end] === '"') { const start = end; end = source.indexOf('"', end + 1); literals.add(source.slice(start + 1, end)); }
      else if (source[end] === '(') depth++;
      else if (source[end] === ')') depth--;
      end++;
    } while (depth);
  }
  return [...literals];
}

test('every badge message is translated in every shipped locale', () => {
  const messages = displayedText('web/nemoclaw/scripts/_course_badge.js');
  assert.ok(messages.includes('Save Changes') && messages.includes('Create Badge'), 'both sides of a choice are found');
  const originalDocument = globalThis.document;
  const locales = fs.readdirSync('i18n').map(code => `i18n/${code}/locale.json`)
    .filter(file => fs.existsSync(file)).map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  assert.ok(locales.length);
  try {
    for (const { locale, url_code: code, profile } of locales) {
      const { html_lang: lang } = JSON.parse(fs.readFileSync(profile, 'utf8'));
      globalThis.document = { documentElement: { lang } };
      localeRuntime.clearCourseLocaleMisses();
      const translated = ['Get your course badge', ...messages].map(message => localeRuntime.localizeCourseUiText(message));
      assert.deepEqual(localeRuntime.courseLocaleMisses(), [], locale);
      assert.equal(translated.some(value => messages.includes(value)), false, `${locale} keeps an English message`);
      const page = fs.readFileSync(`i18n/${code}/resources/web/nemoclaw/04c-going-further.html.json`, 'utf8');
      assert.ok(page.includes(`<strong>${localeRuntime.localizeCourseUiText('Remove Badge')}</strong>`), `${locale} page text names the button it shows`);
    }
  } finally {
    globalThis.document = originalDocument;
    localeRuntime.clearCourseLocaleMisses();
  }
});

test('the finish page issues, keeps, prints, and removes a badge in a browser', { timeout: 60000 }, async t => {
  const { chromium } = createRequire(path.resolve('scripts/runtime/package.json'))('playwright-core');
  const root = path.resolve('.');
  const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };
  const server = http.createServer((request, response) => {
    const file = path.resolve(root, `.${new URL(request.url, 'http://localhost').pathname}`);
    if (!file.startsWith(`${root}${path.sep}`)) { response.writeHead(403).end(); return; }
    fs.readFile(file, (error, body) => {
      response.writeHead(error ? 404 : 200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
      response.end(error ? '' : body);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : execFileSync('python3', ['scripts/runtime/host_browser.py'], { encoding: 'utf8' }).trim(),
  });
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const finishPage = `${origin}/web/nemoclaw/04c-going-further.html`;
    const name = '<img src=x onerror="window.injected=1"> Ada';
    const newContext = async () => {
      const context = await browser.newContext();
      context.sent = [];
      await context.route('**/*', route => {
        const request = route.request();
        context.sent.push(`${request.url()} ${request.postData() || ''}`);
        return request.url().startsWith(`${origin}/`) ? route.continue() : route.abort();
      });
      return context;
    };
    const panelState = page => page.locator('#course-badge-panel').getAttribute('data-state');
    const open = async (context, url = finishPage) => {
      const page = await context.newPage();
      await page.goto(url);
      await page.waitForFunction(() => window.__nemoclawCourseBadge);
      return page;
    };

    await t.test('evidence left by a version without badges counts, without consent and after the tab closes', async () => {
      const context = await newContext();
      let page = await open(context, `${origin}/web/nemoclaw/index.html`);
      assert.equal(await page.locator('[data-activity-badge]').getAttribute('hidden'), '');
      await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [EVIDENCE_KEY, evidenceFor(IDS.slice(0, -1))]);
      await page.goto(finishPage);
      await page.locator('.course-badge-remaining a').first().waitFor();
      assert.equal(await page.locator('.course-badge-remaining a').count(), 1);
      assert.equal(await page.locator('.course-badge-segment.lit').count(), IDS.length - 1);
      await page.close();

      page = await open(context, `${origin}/web/nemoclaw/index.html`);
      assert.equal(await page.evaluate(key => sessionStorage.getItem(key), EVIDENCE_KEY), null, 'the new tab has no evidence of its own');
      await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [EVIDENCE_KEY, evidenceFor(IDS.slice(-1))]);
      await page.reload();
      await page.locator('.activity-control-toggle').click();
      await page.locator('[data-activity-badge]').click();
      await page.waitForURL(/04c-going-further\.html#course-badge$/);
      assert.equal(await panelState(page), 'ready');
      await page.locator('.course-badge-form input').fill(name);
      await page.keyboard.press('Enter');
      await page.locator('.course-badge-card[data-basis="recorded"]').waitFor();
      assert.equal(await panelState(page), 'issued');
      assert.equal(await page.evaluate(() => document.activeElement.className), 'course-badge-card');
      await page.close();

      page = await open(context);
      assert.equal(await page.locator('.course-badge-name').textContent(), name, 'a name is text, never markup');
      assert.equal(await page.evaluate(() => window.injected), undefined);
      assert.equal(context.sent.some(entry => /onerror|Ada/.test(decodeURIComponent(entry))), false, 'the name never leaves the browser');

      const printed = await page.evaluate(() => new Promise(resolve => {
        window.print = () => resolve([...document.body.children].map(node => node.className));
        document.querySelector('.course-badge-view .action-btn').click();
      }));
      assert.equal(printed.at(-1), 'course-badge-sheet');
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.locator('main').isVisible(), false);
      assert.equal(await page.locator('.course-badge-sheet .course-badge-limit').textContent(), 'This is a course badge, not a DLI certificate.');
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await page.emulateMedia({ media: 'screen' });
      assert.equal(await page.locator('.course-badge-sheet').count(), 0);
      assert.equal(await page.locator('main').isVisible(), true);

      // The saved image is the card itself: its border is the edge of the file, and nothing surrounds it.
      const savePng = async () => {
        const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as PNG' }).click()]);
        assert.equal(download.suggestedFilename(), 'nemoclaw-course-badge.png');
        assert.equal(await page.locator('.course-badge-status').textContent(), 'The badge image was downloaded.');
        assert.equal(await page.locator('.course-badge-sheet').count(), 0);
        return fs.readFileSync(await download.path());
      };
      const readPng = png => page.evaluate(async base64 => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const { width, height } = canvas;
        const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data];
        // Dark pixels where the name stands, to the right of the emblem.
        const body = context.getImageData(width * .4, 0, width * .5, height / 2).data;
        let ink = 0;
        for (let i = 0; i < body.length; i += 4) if (body[i + 3] === 255 && body[i] < 60 && body[i + 1] < 60 && body[i + 2] < 60) ink++;
        return {
          width, height, ink, corners: [pixel(0, 0), pixel(width - 1, 0), pixel(0, height - 1), pixel(width - 1, height - 1)].map(value => value[3]),
          edges: [pixel(width / 2, 0), pixel(0, height / 2), pixel(width - 1, height / 2)], inside: pixel(12, height / 2),
        };
      }, png.toString('base64'));
      const png = await savePng();
      const image = await readPng(png);
      assert.ok(image.width > 1000 && image.width <= 1520 && image.height > 500 && image.height < 900, `${image.width} x ${image.height}`);
      assert.deepEqual(image.edges, Array(3).fill([63, 105, 0, 255]), 'the border touches the edges of the image');
      assert.deepEqual(image.corners, [0, 0, 0, 0], 'the area outside the rounded corners is transparent');
      assert.deepEqual(image.inside, [255, 255, 255, 255]);
      assert.ok(image.ink > 1000, 'the name is drawn');
      await page.evaluate(() => { document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; });
      await page.setViewportSize({ width: 390, height: 800 });
      assert.ok(png.equals(await savePng()), 'the image is the same in either theme and on a narrow screen');
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = done => done(null); });
      await page.getByRole('button', { name: 'Save as PNG' }).click();
      await page.getByText('The image could not be created. Use Print or Save as PDF.').waitFor();
      assert.equal(await page.locator('.course-badge-kicker').textContent(), 'Course Badge');
      assert.equal(context.sent.some(entry => /onerror|Ada/.test(decodeURIComponent(entry))), false, 'saving an image sends nothing');
      await page.getByRole('button', { name: 'Edit Badge' }).click();
      await page.locator('.course-badge-form input').fill('Grace');
      await page.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(await page.locator('.course-badge-name').textContent(), name);
      await page.getByRole('button', { name: 'Remove Badge' }).click();
      assert.equal(await page.locator('.course-badge-card').count(), 0);
      assert.equal(await page.evaluate(key => localStorage.getItem(key).includes('Ada'), BADGE_KEY), false);
      await context.close();
    });

    await t.test('a finish the browser cannot see is shown as reported by the learner', async () => {
      const context = await newContext();
      const page = await open(context);
      assert.equal(await page.locator('.course-badge-remaining a').count(), IDS.length);
      assert.equal(await panelState(page), 'empty');
      await page.locator('.course-badge-view summary').click();
      await page.locator('[name="badge-name"]').fill('Ada');
      // Finishing an exercise elsewhere redraws the form; typed text stays.
      await page.evaluate(id => window.__nemoclawCourseBadge.recordMilestones([{ id }]), IDS[0]);
      assert.equal(await page.locator('.course-badge-remaining a').count(), IDS.length - 1);
      assert.equal(await page.locator('[name="badge-name"]').inputValue(), 'Ada');
      assert.equal(await page.evaluate(() => document.activeElement.name), 'badge-name', 'the cursor stays in the field');
      assert.equal(await page.locator('.course-badge-form input').count(), 1, 'the learner enters a name and nothing else');
      await page.getByRole('button', { name: 'Create Badge' }).click();
      await page.locator('.course-badge-card[data-basis="reported"]').waitFor();
      assert.equal(await page.locator('.course-badge-basis').textContent(), 'The learner reported finishing an earlier version of this course. The date is when this badge was created.');
      const today = await page.evaluate(() => new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(new Date()));
      assert.equal(await page.locator('.course-badge-date').textContent(), today);
      assert.equal(await page.locator('.course-badge-card .course-badge-segment.lit').count(), 0);
      await context.close();
    });

    await t.test('the option for earlier versions ends after its last day', async () => {
      const context = await newContext();
      await context.clock.setFixedTime(new Date('2027-02-01T12:00:00'));
      const page = await open(context);
      await page.locator('.course-badge-remaining a').first().waitFor();
      assert.equal(await page.locator('.course-badge-view details, .course-badge-form').count(), 0);
      await context.close();
    });

    await t.test('a page without its exercise list says so and keeps working', async () => {
      const context = await newContext();
      await context.route('**/activity_milestones.json', route => route.abort());
      const page = await context.newPage();
      await page.goto(finishPage);
      await page.locator('#course-badge-panel[data-state="failed"]').waitFor();
      assert.equal(await page.locator('#course-badge-panel').textContent(), 'The exercise list did not load. Reload this page to see your badge.');
      assert.equal(await page.locator('.topbar .theme-toggle').count(), 1, 'the rest of the page still starts');
      await context.close();
    });

    await t.test('a browser that still holds the previous progress script loses only the badge', async () => {
      const context = await newContext();
      // The version before the badge had no record on the window and exported nothing about one.
      const previous = fs.readFileSync('web/activity/_activity_runtime.js', 'utf8')
        .replace(/^export (function \w*badge)/gim, '$1')
        .replace('windowTarget.__nemoclawCourseBadge = badge;', '');
      await context.route('**/_activity_runtime.js', route => route.fulfill({ contentType: 'text/javascript', body: previous }));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(finishPage);
      await page.locator('#course-badge-panel[data-state="failed"]').waitFor();
      assert.deepEqual(errors, []);
      assert.match(await page.locator('#finish-course-status').textContent(), /^Remote progress is off/, 'the finish step still starts');
      await context.close();
    });

    await t.test('a badge script that never arrives leaves the finish step working', async () => {
      const context = await newContext();
      await context.route('**/_course_badge.js', route => route.abort());
      const page = await context.newPage();
      await page.goto(finishPage);
      await page.waitForFunction(() => document.getElementById('finish-course-status').textContent.startsWith('Remote progress is off'));
      assert.equal(await page.locator('.activity-control-toggle').count(), 1);
      await context.close();
    });
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
