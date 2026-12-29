// Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// The learner's own record of completed exercises, and the course badge it earns. Exercise evidence
// is tab-scoped, so this record keeps completions after the tab closes. It never leaves the browser.
const BADGE_STORAGE_KEY = 'dli_activity:nemoclaw:badge:v1';

export const BADGE_NAME_LIMIT = 80;

// Course versions without this record cleared exercise evidence with the tab or lab. Through this day,
// a learner who finished one of them can create a badge that says the finish was reported.
export const EARLIER_COMPLETION_UNTIL = '2027-01-31';

export function toDay(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function fromDay(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Date rolls 2026-02-31 over to March, so an impossible day does not survive the round trip.
  return toDay(date) === day ? date : null;
}

function cleanName(value) {
  const name = String(value ?? '').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...name].slice(0, BADGE_NAME_LIMIT).join('').trim();
}

function emptyRecord() {
  return { milestones: {}, earnedOn: null, reportedOn: null, name: '' };
}

function parseRecord(raw) {
  const value = JSON.parse(raw);
  const record = emptyRecord();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return record;
  const milestones = value.milestones && typeof value.milestones === 'object' ? value.milestones : {};
  for (const [id, day] of Object.entries(milestones)) {
    if (fromDay(day)) record.milestones[id] = day;
  }
  record.earnedOn = fromDay(value.earnedOn) ? value.earnedOn : null;
  record.reportedOn = fromDay(value.reportedOn) ? value.reportedOn : null;
  record.name = typeof value.name === 'string' ? cleanName(value.name) : '';
  return record;
}

export function createBadgeRecord({
  milestoneIds,
  windowTarget = globalThis.window,
  storageTarget,
  now = () => new Date(),
} = {}) {
  if (storageTarget === undefined) {
    try { storageTarget = windowTarget?.localStorage ?? null; } catch (_) { storageTarget = null; }
  }
  const ids = [...(milestoneIds || [])];
  const listeners = new Set();
  let memory = emptyRecord();

  // Read storage on every use: another course tab may have added a completion.
  const read = () => {
    try {
      const raw = storageTarget?.getItem(BADGE_STORAGE_KEY);
      if (raw) memory = parseRecord(raw);
    } catch (_) {}
    return { ...memory, milestones: { ...memory.milestones } };
  };
  const snapshot = () => {
    const record = read();
    return Object.freeze({
      completed: Object.freeze(ids.filter(id => record.milestones[id])),
      total: ids.length,
      earnedOn: record.earnedOn,
      reportedOn: record.earnedOn ? null : record.reportedOn,
      name: record.name,
      issued: Boolean(record.name && (record.earnedOn || record.reportedOn)),
    });
  };
  const publish = () => {
    const state = snapshot();
    for (const listener of listeners) {
      try { listener(state); } catch (_) {}
    }
    return state;
  };
  const write = record => {
    memory = record;
    try { storageTarget?.setItem(BADGE_STORAGE_KEY, JSON.stringify(record)); } catch (_) {}
    return publish();
  };
  const acceptsEarlierCompletion = () => toDay(now()) <= EARLIER_COMPLETION_UNTIL;

  windowTarget?.addEventListener?.('storage', event => {
    if (event.key === BADGE_STORAGE_KEY) publish();
  });

  return {
    snapshot,
    acceptsEarlierCompletion,
    // Each marker is an exercise success seen in this browser, or one the service confirmed.
    recordMilestones(markers) {
      const record = read();
      let changed = false;
      for (const { id, completedAt } of markers) {
        if (!ids.includes(id) || record.milestones[id]) continue;
        record.milestones[id] = (completedAt && toDay(completedAt)) || toDay(now());
        changed = true;
      }
      // An earned badge stays earned if a later course version adds a milestone.
      if (!record.earnedOn && ids.length && ids.every(id => record.milestones[id])) {
        record.earnedOn = ids.map(id => record.milestones[id]).sort().at(-1);
        changed = true;
      }
      if (changed) write(record);
      return changed;
    },
    // The learner supplies only a name. The day comes from the exercise record, or is the day a
    // learner who finished an earlier version creates the badge. Later name edits keep it.
    issue({ name, finishedEarlier = false } = {}) {
      const record = read();
      const cleaned = cleanName(name);
      if (!cleaned) return false;
      if (!record.earnedOn && !record.reportedOn) {
        if (!finishedEarlier || !acceptsEarlierCompletion()) return false;
        record.reportedOn = toDay(now());
      }
      record.name = cleaned;
      write(record);
      return true;
    },
    // Removes the badge and the name. Completed exercises stay recorded.
    remove() {
      write({ ...read(), name: '', reportedOn: null });
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
  };
}
