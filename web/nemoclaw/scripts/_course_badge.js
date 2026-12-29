// Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Draws the course badge from the learner's local record: a progress ring with one segment for each
// exercise, the name form, and the finished badge. The record itself lives in ../../activity/.
import { BADGE_NAME_LIMIT, fromDay } from "../../activity/_badge_record.js";
import { localizeCourseUiText } from "./_locale.js";

const COURSE_TITLE = "Securing Agents with OpenShell and NemoClaw";
const SVG = "http://www.w3.org/2000/svg";
const text = value => localizeCourseUiText(value);

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value == null) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  node.append(...children.filter(child => child != null));
  return node;
}

function shape(tag, attributes, content) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

function formatDay(day) {
  return new Intl.DateTimeFormat(document.documentElement.lang || "en", { dateStyle: "long" }).format(fromDay(day));
}

// One ring segment per exercise. A badge for a reported finish has no lit segments,
// because the course did not record those exercises.
function emblem({ lit, total, achieved }) {
  const svg = shape("svg", { viewBox: "0 0 200 200", class: "course-badge-emblem", "aria-hidden": "true", focusable: "false" });
  svg.append(shape("circle", { cx: 100, cy: 100, r: 76, class: "course-badge-disc" }));
  const gap = 5;
  const span = 360 / total;
  const point = degrees => {
    const radians = (degrees - 90) * Math.PI / 180;
    return `${(100 + 90 * Math.cos(radians)).toFixed(2)} ${(100 + 90 * Math.sin(radians)).toFixed(2)}`;
  };
  for (let index = 0; index < total; index++) {
    const start = index * span + gap / 2;
    const end = (index + 1) * span - gap / 2;
    svg.append(shape("path", {
      d: `M ${point(start)} A 90 90 0 0 1 ${point(end)}`,
      class: index < lit ? "course-badge-segment lit" : "course-badge-segment",
    }));
  }
  svg.append(shape("text", { x: 100, y: 58, class: "course-badge-mark" }, "NVIDIA DLI"));
  if (achieved) {
    svg.append(
      shape("path", { d: "M100 70 L132 81 V107 C132 129 118 142 100 150 C82 142 68 129 68 107 V81 Z", class: "course-badge-shield" }),
      shape("path", { d: "M85 109 L96 120 L117 96", class: "course-badge-check" }),
    );
  } else {
    svg.append(shape("text", { x: 100, y: 121, class: "course-badge-count" }, `${lit}/${total}`));
  }
  return svg;
}

function badgeCard(state) {
  const recorded = Boolean(state.earnedOn);
  return element("div", { class: "course-badge-card", "data-basis": recorded ? "recorded" : "reported", tabindex: "-1" },
    emblem({ lit: recorded ? state.total : 0, total: state.total, achieved: true }),
    element("div", { class: "course-badge-body" },
      element("p", { class: "course-badge-kicker" }, text("Course badge")),
      element("p", { class: "course-badge-name", dir: "auto" }, state.name),
      element("p", {}, text("Completed the hands-on exercises in")),
      element("p", { class: "course-badge-title" }, text(COURSE_TITLE)),
      element("p", { class: "course-badge-date" }, formatDay(state.earnedOn || state.reportedOn)),
      element("p", { class: "course-badge-basis" }, text(recorded
        ? "The course recorded every exercise."
        : "The learner reported finishing an earlier version of this course. The date is when this badge was created.")),
      element("p", { class: "course-badge-limit" }, text("This is a course badge, not a DLI certificate.")),
    ));
}

// Print a copy placed directly under <body>, so the page around the badge stays off the sheet.
function printBadge(state) {
  const sheet = element("div", { class: "course-badge-sheet" }, badgeCard(state));
  const pageTitle = document.title;
  const finish = () => {
    sheet.remove();
    delete document.documentElement.dataset.print;
    document.title = pageTitle;
  };
  document.body.append(sheet);
  document.documentElement.dataset.print = "course-badge";
  document.title = `${text("Course badge")} - ${text(COURSE_TITLE)}`;
  window.addEventListener("afterprint", finish, { once: true });
  window.print();
}

// The record comes from the window, not from an import: for some minutes after a release a browser can
// still hold the previous _activity_runtime.js, and importing a name it lacks would stop the script.
export function mountCourseBadge(host, { badge = window.__nemoclawCourseBadge, milestones }) {
  if (!host) return;
  if (!badge) {
    host.dataset.state = "failed";
    host.replaceChildren(element("p", {}, text("The exercise list did not load. Reload this page to see your badge.")));
    return;
  }
  const status = element("p", { class: "course-badge-status", role: "status", "aria-live": "polite" });
  const view = element("div", { class: "course-badge-view" });
  host.replaceChildren(status, view);
  let editing = false;
  let shown = "";
  // A redraw can happen while the learner fills in the form, so typed values and focus outlive it.
  let draft = {};
  let earlierOpen = false;

  const render = (state, { focus } = {}) => {
    shown = JSON.stringify(state);
    const active = view.contains(document.activeElement) ? document.activeElement.getAttribute("name") : null;
    earlierOpen = view.querySelector("details")?.open ?? false;
    const issued = state.issued && !editing;
    host.dataset.state = issued ? "issued" : state.earnedOn || state.issued ? "ready" : "empty";
    if (issued) view.replaceChildren(...issuedView(state));
    else if (state.earnedOn || state.issued) view.replaceChildren(nameView(state));
    else view.replaceChildren(...progressView(state));
    if (focus || active) view.querySelector(focus || `[name="${active}"]`)?.focus();
  };

  function nameForm(state, { finishedEarlier = false, onCancel } = {}) {
    const nameInput = element("input", {
      type: "text", name: "badge-name", autocomplete: "name", maxlength: BADGE_NAME_LIMIT, required: true, dir: "auto",
      value: draft.name ?? state.name, oninput: event => { draft.name = event.target.value; },
    });
    const submit = event => {
      event.preventDefault();
      const wasEditing = editing;
      editing = false;
      if (!badge.issue({ name: nameInput.value, finishedEarlier })) {
        editing = wasEditing;
        status.textContent = text("Enter a name for the badge.");
        nameInput.focus();
        return;
      }
      draft = {};
      status.textContent = text("Your badge is ready.");
      render(badge.snapshot(), { focus: ".course-badge-card" });
    };
    return element("form", { class: "course-badge-form", onsubmit: submit },
      element("label", {}, element("span", {}, text("Name on the badge")), nameInput),
      element("div", { class: "course-badge-actions" },
        element("button", { type: "submit", class: "action-btn" }, text(state.issued ? "Save Changes" : "Create Badge")),
        onCancel ? element("button", { type: "button", class: "action-btn secondary", onclick: onCancel }, text("Cancel")) : null),
      element("p", { class: "course-badge-hint" }, text("Your name stays in this browser.")));
  }

  function progressView(state) {
    const remaining = Object.entries(milestones).filter(([id]) => !state.completed.includes(id));
    return [
      element("div", { class: "course-badge-progress" },
        emblem({ lit: state.completed.length, total: state.total, achieved: false }),
        element("div", {},
          element("p", { class: "course-badge-lead" }, `${text("Exercises completed in this browser:")} ${state.completed.length}/${state.total}`),
          element("p", { id: "course-badge-remaining" }, text("Still to complete")),
          element("ul", { class: "course-badge-remaining", "aria-labelledby": "course-badge-remaining" },
            ...remaining.map(([, milestone]) => element("li", {}, element("a", { href: milestone.href }, text(milestone.label))))))),
      badge.acceptsEarlierCompletion() ? element("details", { class: "course-disclosure", open: earlierOpen },
        element("summary", {}, text("Finished the course before badges were available?")),
        element("p", {}, text("Earlier versions of this course cleared exercise records when the tab or lab closed, so this page cannot look them up. Enter your name to create a badge. It will show today's date and say that you reported finishing earlier.")),
        nameForm(state, { finishedEarlier: true })) : null,
    ].filter(Boolean);
  }

  function nameView(state) {
    const recorded = Boolean(state.earnedOn);
    const cancel = () => {
      editing = false;
      draft = {};
      render(state, { focus: "[data-badge-edit]" });
    };
    return element("div", { class: "course-badge-progress" },
      emblem({ lit: recorded ? state.total : 0, total: state.total, achieved: true }),
      element("div", {},
        state.issued ? null : element("p", { class: "course-badge-lead" }, text("All exercises are complete. Enter the name to show on your badge.")),
        nameForm(state, { onCancel: state.issued ? cancel : null })));
  }

  function issuedView(state) {
    const edit = () => {
      editing = true;
      status.textContent = "";
      render(state, { focus: "input" });
    };
    const remove = () => {
      badge.remove();
      status.textContent = text("The badge was removed. Your exercise record is unchanged.");
      view.querySelector("input, summary, a")?.focus();
    };
    return [
      badgeCard(state),
      element("div", { class: "course-badge-actions" },
        element("button", { type: "button", class: "action-btn", onclick: () => printBadge(state) }, text("Print or Save as PDF")),
        element("button", { type: "button", class: "action-btn secondary", "data-badge-edit": true, onclick: edit }, text("Edit Badge")),
        element("button", { type: "button", class: "action-btn secondary", onclick: remove }, text("Remove Badge"))),
    ];
  }

  badge.subscribe(state => { if (JSON.stringify(state) !== shown) render(state); });
}
