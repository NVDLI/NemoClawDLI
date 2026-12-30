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
      element("p", { class: "course-badge-kicker" }, text("Course Badge")),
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
  document.title = `${text("Course Badge")} - ${text(COURSE_TITLE)}`;
  window.addEventListener("afterprint", finish, { once: true });
  window.print();
}

const IMAGE_SCALE = 2;

// Each line of text where the browser laid it out, so long names and translations wrap as they do on the card.
function textLines(root) {
  const lines = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let line = null;
    let at = 0;
    for (const character of node.data) {
      range.setStart(node, at);
      range.setEnd(node, at += character.length);
      const { left, top, height } = range.getBoundingClientRect();
      if (!line || (height && Math.abs(top - line.top) > height / 2)) {
        line = { content: "", left, top, style: getComputedStyle(node.parentElement) };
        lines.push(line);
      }
      line.content += character;
      if (height) line.left = Math.min(line.left, left);
    }
  }
  return lines;
}

function setFont(context, style) {
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
}

function drawEmblem(context, svg) {
  for (const node of svg.children) {
    const style = getComputedStyle(node);
    context.fillStyle = style.fill;
    if (node.localName === "text") {
      setFont(context, style);
      context.textAlign = "center";
      context.fillText(node.textContent, node.getAttribute("x"), node.getAttribute("y"));
      continue;
    }
    const path = new Path2D(node.getAttribute("d") || "");
    if (node.localName === "circle") path.arc(...["cx", "cy", "r"].map(name => Number(node.getAttribute(name))), 0, 2 * Math.PI);
    if (style.fill !== "none") context.fill(path);
    if (style.stroke === "none") continue;
    context.globalAlpha = Number(style.strokeOpacity);
    context.strokeStyle = style.stroke;
    context.lineWidth = parseFloat(style.strokeWidth);
    context.lineCap = style.strokeLinecap;
    context.lineJoin = style.strokeLinejoin;
    context.stroke(path);
    context.globalAlpha = 1;
  }
}

// The image is drawn from the printed layout, so it looks the same in either theme and on a narrow screen.
// It ends at the edge of the card, and the area outside the rounded corners is transparent.
function badgeImage(state) {
  const card = badgeCard(state);
  const sheet = element("div", { class: "course-badge-sheet", "data-image": true, "aria-hidden": "true" }, card);
  document.body.append(sheet);
  try {
    const box = card.getBoundingClientRect();
    const style = getComputedStyle(card);
    const canvas = element("canvas", { width: Math.ceil(box.width * IMAGE_SCALE), height: Math.ceil(box.height * IMAGE_SCALE) });
    const context = canvas.getContext("2d");
    context.scale(IMAGE_SCALE, IMAGE_SCALE);
    context.translate(-box.left, -box.top);
    context.fillStyle = style.backgroundColor;
    context.strokeStyle = style.borderTopColor;
    context.beginPath();
    context.roundRect(box.left + .5, box.top + .5, box.width - 1, box.height - 1, parseFloat(style.borderTopLeftRadius));
    context.fill();
    context.stroke();

    const svg = card.querySelector("svg");
    const place = svg.getBoundingClientRect();
    context.save();
    context.translate(place.left, place.top);
    context.scale(place.width / 200, place.height / 200);
    drawEmblem(context, svg);
    context.restore();

    for (const { content, left, top, style: font } of textLines(card.querySelector(".course-badge-body"))) {
      setFont(context, font);
      context.fillStyle = font.color;
      context.direction = font.direction;
      context.textAlign = "left";
      context.fillText(content.trim(), left, top + context.measureText(content).fontBoundingBoxAscent);
    }
    return canvas;
  } finally {
    sheet.remove();
  }
}

async function saveBadgeImage(state) {
  const blob = await new Promise(resolve => badgeImage(state).toBlob(resolve, "image/png"));
  if (!blob) throw new Error("the browser returned no image");
  const url = URL.createObjectURL(blob);
  element("a", { href: url, download: "nemoclaw-course-badge.png" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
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
    const saveImage = async () => {
      let saved = true;
      try {
        await saveBadgeImage(state);
      } catch (error) {
        console.error("[course badge] image:", error);
        saved = false;
      }
      status.textContent = text(saved ? "The badge image was downloaded." : "The image could not be created. Use Print or Save as PDF.");
    };
    return [
      badgeCard(state),
      element("div", { class: "course-badge-actions" },
        element("button", { type: "button", class: "action-btn", onclick: () => printBadge(state) }, text("Print or Save as PDF")),
        element("button", { type: "button", class: "action-btn", onclick: saveImage }, text("Save as PNG")),
        element("button", { type: "button", class: "action-btn secondary", "data-badge-edit": true, onclick: edit }, text("Edit Badge")),
        element("button", { type: "button", class: "action-btn secondary", onclick: remove }, text("Remove Badge"))),
    ];
  }

  badge.subscribe(state => { if (JSON.stringify(state) !== shown) render(state); });
}
