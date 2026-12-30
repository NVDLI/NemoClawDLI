# Changelog

This file records changes by public release. Release artifacts, integrity files, and rollback rules
are defined in [`docs/release_artifacts.md`](docs/release_artifacts.md).

## Unreleased

- Add a course badge to the Going Further page. A learner who completes all 11 hands-on exercises
  can put a name on the badge and print it, save it as a PDF, or download it as a PNG image cropped to
  the card. The exercise record and the name stay in the browser, so the badge needs no cookie consent
  and the course never sends them. It also keeps completions after the tab closes, which earlier
  versions did not. Through January 31, 2027, learners who finished an earlier version can create a
  badge that shows the day it was created and says that they reported the finish. The start page
  explains the badge and says that this course does not offer a DLI certificate. All five languages are
  included.

- Say what a missing API key stops (#247). Module 2b said its example questions "work before you
  add a key", but only their ranking does: the answer calls the chat model, which on a public page
  needs the learner's key. The paragraph now says that ranking the examples makes no embedding call
  and that writing the answer still calls the chat model, in all five languages. A model call on the
  NVIDIA route with no saved key now stops before sending and says to add a key in the API key
  panel. Before, it went out as `Bearer null`, and the 401 that came back read as a rejected key. A
  learner-selected endpoint still runs without a key and no longer receives an empty bearer.

- Keep Module 2b's exercises working while the hosted embedding model is down. The course now ships
  vectors for the texts its exercises embed in each of the five languages, computed ahead with the
  same model, and uses them only when the default embedding route fails. The output then says so.
  Changed text, a rejected key, and a learner's own embedding service still report their own errors.
  NVIDIA answers HTTP 400 when a hosted model is down; the error now calls that an outage instead of
  a rejected request. A check fails when an exercise text changes without a matching vector.

- Read every `tools.toolSearch` shape in Module 3's Health and Recover cells. Current NemoClaw
  launchables set it to `{"mode":"tools"}`, OpenClaw's structured Tool Search, so Health reported a
  healthy launchable as "likely the cause" and Recover would have turned NemoClaw's default off.
  Both cells now name the mode (off, structured, or the older `true` code bridge), and Recover
  changes only the code bridge. Older launchables that report `false` or `true` behave as before.
  Module 3a also explains that current launchables hand out a one-use `/api/agent/launch` link, so
  the probe reads the gateway token through the launchable terminal.

- Point OpenShell links at `ai-openshell/openshell`, its home since NVIDIA contributed it to the
  Cloud Native Computing Foundation (CNCF), and name it "OpenShell" in the Module 4a figure. Link
  the Deep Researcher Agent Blueprint (formerly AI-Q), the `NVIDIA-NeMo` repositories, and the
  current Anthropic and OpenAI docs. Activity referral IDs are unchanged, so earlier records keep
  resolving.

- Move filelock to 4.3.3 in the scanner tools' hashed lock. Nothing else in the lock changes.

- Publish the activity runtime with the course on the DLI CDN. Every lesson loads
  `../activity/_activity_runtime.js`, but CDN preparation copied only the course and `shared/`
  folders, so a CDN publication left the runtime out. Each selected language now carries its
  `activity/` folder, and the publisher owns those folders. Preparation fails when a course page
  loads a folder the publication lacks. The site foyer's Production, branch, and language links now
  open `nemoclaw/index.html`, because the CDN refuses a bare folder.

- Move Module 2b's embeddings to `nvidia/nemotron-3.5-embed-1b`. NVIDIA retired
  `nvidia/nemotron-3-embed-1b` on 2026-11-23, so every embedding cell and the Try-it artifact on 2b
  failed with HTTP 410. The prebuilt document and example-query vectors are rebuilt with the new
  model, a saved setting that still names a retired hosted default moves to the new one, and a
  custom embedding service keeps its own model. Thanks to Pini (@pinikop) for the report.

- Update the browser bundle to zod 4.6.7, @langchain/core 1.5.0, @langchain/langgraph 1.7.5, and
  @langchain/openai 1.5.8; the scanner tools to cyclonedx-bom 8.0.1 and pip 26.3; the material tools
  to lxml 6.2.1, markdownify 1.2.4, and soupsieve 4.1.4; the CodeQL Action to 4.39.5; and the
  dependency review Action to 5.0.1. Tool schemas sent to models now declare JSON Schema 2020-12. Tool
  calls, argument checks, and the agent loop are unchanged. Thanks to Dependabot for the scanner,
  material-tool, and Action proposals.

- Move Playwright to 1.65.1 in the runtime lock, the browser runtime contract, every GitLab browser
  job image (pinned by digest), and the license table together, so CI keeps pairing the driver with
  the Chromium it was built for. The 1.65.1 image still runs Node 26 without corepack, which the
  GitLab browser jobs already install. Thanks to Dependabot for the proposal in #228.

- Move Playwright to 1.65.2 in the same places, still on Chromium build 1255; the scanner tools to
  cyclonedx-bom 9.0.2 with cyclonedx-python-lib 11.14.0, which 9.0 requires to be 11.12 or later; and
  the setup-node Action to 7.2.0. Thanks to Dependabot for the proposals in #228, #237, and #238.

- Move Playwright to 1.66.1 in the same places, now on Chromium build 1260; the scanner tools to pip
  26.3.1; the material tools to soupsieve 4.1.6; and the CodeQL Action to 4.39.7. Thanks to Dependabot
  for the proposals in #249, #250, #251, and #252. Two browser audits now read final colors and
  alignment the way current Chromium reports them.

- Keep lab progress syncing after a second sign-in. Opening the lab again in another tab resets
  its XSRF cookie, so a course tab's Activity writes failed until it reloaded, and the milestones
  it earned meanwhile never reached central Activity. A lab write rejected with 403 now takes the
  lab's current token once and repeats, unless the lab now delivers a different course.

- Make course milestones complete reliably. "Make your first model call" no longer waits for the
  API key to be saved again on Module 1a, which never happened for a learner who saved it earlier.
  Either 1a model-call exercise now completes it. Either 3b workspace exercise completes "Inspect
  your workspace". In 4a, reading the live policy or running the policy comparison completes "Check
  the policy boundary", even when the prediction and the live result disagree. The build now fails
  when a milestone names an exercise that is missing from its page.

- Restore the Activity runtime's stored progress flags. The s-fx-43-v1 lab scopes them to its
  allocation and saves them, and its course adapter stopped with "pinned source drifted" once the
  milestone change above removed them, so new labs could not serve the course.

- Show the code of Module 1a's first model call, "One stateless chat completion", when the page
  opens. It is the first code a learner meets, and it stays open after Run, like the wire-format
  cell below it.

- Keep long run-cell output readable inside a lesson's expandable sections. The output pane now
  scrolls as one region; before, each log and returned-value block shrank to fit it, leaving the
  last block one line tall behind its own scroll bar.

- Redraw the Module 1a agent-loop figure with its three numbered parts, perception, reasoning, and
  action, inside the agent, so it matches the lesson text beside it. The Spanish, Brazilian
  Portuguese, Simplified Chinese, and Taiwan Traditional Chinese figures share its layout, and the
  Spanish figure now names the environment "Entorno", as the lesson does. Thanks to Vanessa
  Bellotti for the figure design.

- Name NVIDIA OpenShell, not OpenClaw, in the course abstract, matching the course title. The
  course home, the course card, the canonical copy, and all four translations change together. Thanks
  to Vanessa Bellotti for the report.

- Move Playwright to 1.64.1 in the runtime lock, the browser runtime contract, every GitLab
  browser job image (pinned by digest), and the license table together, so CI pairs the driver
  with the Chromium it was built for. The 1.64.1 image runs Node 26, which no longer bundles
  corepack, so the GitLab browser jobs install the pinned corepack 0.36.0 beside the image's yarn;
  it still verifies the pnpm hash. This supersedes the lock-only proposal in #180.

- Let custom model endpoints with wildcard CORS answer the published course. A failed
  credentialed request to another origin is repeated once without browser credentials, and that
  endpoint keeps the working mode while the page stays open; a cookie-protected launchable keeps
  its credentials. Thanks to Pini (@pinikop) for the report and the approach this change follows.

- Keep a renewed Activity session expiry from an accepted progress or referral write, so a
  learner journey stays one session past its original deadline. Earlier, malformed, or missing
  renewals leave the stored session unchanged, and a renewal never extends a replacement session.
  Thanks to James Wormwell (@jwormwell-nvidia) for the report.

- Let the one-call cell on Module 1a use the model chosen in course setup on the hosted NVIDIA
  route. The prose snippet above it still shows `model:` in the call shape. Thanks to Pini
  (@pinikop) for the report and the proposed change.

- Rewrite learner instructions on nine lesson pages as short, direct sentences, with steps as
  lists. Thanks to Vadim Kudlay for the prose review and to the independent Claude reviewer for
  automated review of the Spanish, Brazilian Portuguese, Simplified Chinese and Taiwan
  Traditional Chinese updates.
- Serve the course from a NemoClaw Brev launchable at /dli/, where one NVIDIA API key starts
  OpenClaw and serves the course. On a launchable the course uses its own launchable and the
  model relay by default, and Module 3a says so. The launchable also keeps the learner's course
  progress and records milestones without a consent prompt. Thanks to Vadim Kudlay for the
  launchable requirements and to the independent Claude reviewer for automated review of the
  revised Module 3a text in Spanish, Brazilian Portuguese, Simplified Chinese and Taiwan
  Traditional Chinese.

- Preserve shell command boundaries across launchable argument parsers so workspace readback,
  skill installation, and policy parsing work. Compact flow diagrams and settle individual
  node runs after completion or Stop. Release failed gateway handshakes before an explicit retry.
  Thanks to Vadim Kudlay and the course tester for the reproduced failures.

- Bound browser model waits and SDK retries, reconstruct complete streamed responses, and stop
  workflows when required evidence is missing. Keep sandbox package probes temporary and terminate
  their owned processes on completion or Stop.

- Scope the production consent notice to its registered HTTPS host, show progress synchronization
  failures with a reconnect action, and check artifact integrity before merge. Complete milestone
  UI translation drafts in the four supported locales. Thanks to Vadim Kudlay for the refresh report.

- Connect milestone tracking to Performance Cookie consent and simplify the Progress tab and footer.
  Update the Activity SDK and localized runtime controls. Thanks to Lisa Guo for the consent
  and milestone experience requirements; Codex assisted implementation and independent review.

- Support Brev Skybridge launchable links and their host-specific access cookie. Keep access
  credentials bound to the selected launchable and discard obsolete connection audits.
  Thanks to Vadim Kudlay for the connected setup wording and to the independent Codex Astra
  reviewer for automated review of the revised cookie instructions in Spanish, Brazilian
  Portuguese, Simplified Chinese and Taiwan Traditional Chinese.

- Separate scheduled file contents from instructions in Module 3c and retain independent
  file verification. Thanks to Vadim Kudlay for reporting the failure and to the independent
  Codex Astra reviewer for automated review of the four translated prompts.

- Fix policy confirmation when SSH diagnostics follow command output, preserve terminal failure
  states, and initialize the live CLI through shared connection metadata. Keep long source
  collapsed but editable, repair scheduled-run progress, and fit model controls on narrow screens.
  Bound the persona comparison to a hypothetical review. Thanks to the independent Codex Terra
  reviewer for coordinating Spanish, Brazilian Portuguese, Simplified Chinese and Taiwan
  Traditional Chinese updates; this is automated language review.

- Update the CycloneDX scanner and its hashed dependency lock to 7.4.0, and pin CodeQL actions
  to 4.38.0. Update the material tools' Soup Sieve parser to 2.9.2. Document the paired-lock and
  submission requirements for dependency proposals.

- Complete Linux and WSL setup instructions with pinned Python and browser dependencies.
  Place Assistant guidance after model setup, add expanded section navigation, and keep
  session and model controls under optional disclosures. Clarify reflection prompts and tool
  schemas. Preserve conversation memory settings and connection changes, and prevent stream
  cleanup from hanging cancellation. Codex assisted implementation and independent review.
  Thanks to the independent Codex language reviewers for reviewing the changed Spanish,
  Brazilian Portuguese, Simplified Chinese and Taiwan Traditional Chinese text and rendered
  controls under the maintainer's authorization for LLM-backed style review.

- Remove global course modes, their saved preferences, and mode-driven code collapsing.
  Preserve independent section disclosures, nested links, and print restoration. Reject retired
  mode machinery in discovered source and locale resources. Enforce the em-dash rule on encoded
  and translated authored copy, and make required report findings fail the validation command.

- Thanks to Vadim Kudlay for reporting the policy parsing and scheduled-write failures.
  Separate command diagnostics from policy output and verify completion and cleanup across locales.

- Fix Part 3 identifiers on ordinary HTTP and show bounded agent startup progress and failures.
  Validate discovered browser modules and executable cells across HTTP and secure contexts.
  Vadim Kudlay contributed this repair with Codex-assisted implementation and independent review.

- Validate model completions and tool batches before recording exercise results. Preserve current
  inputs, cancellation, connection identity, and owned file or scheduled-job evidence across reruns.
  Clarify the twelve lessons and their figures, and move reusable course behavior into shared helpers.
  Vadim Kudlay contributed this integration with Codex-assisted implementation and contextual review.
  Correct Spanish, Brazilian Portuguese, Simplified Chinese, and Taiwan Traditional Chinese
  instructions, product names and security terminology. Independent Codex language reviews and
  rendered checks support localization acceptance under the maintainer’s explicit instruction.

- Extend Lisa Guo's Activity SDK integration with explicit progress/referral controls,
  manifest-bound session identity, disconnect cancellation, and a progress bar that distinguishes
  local checkpoints from API-confirmed progress, with outage status and retry. Remote syncing is now
  offered through learner opt-in and a concise NVIDIA privacy notice; local course work remains available.
- Support explicitly configured authenticated lab transports with an HTTP warning before consent.
  The lab keeps the NVIDIA Activity upstream on HTTPS. Codex reviewed the updated Spanish, Brazilian
  Portuguese, Simplified Chinese, and Taiwan Traditional Chinese UI under Vadim Kudlay's authority.

- Thanks to Lisa Guo for contributing the Activity SDK, browser-session continuity, and course checkpoint integration.
- Codex reviewed the Activity completion and research-status text in Spanish, Brazilian Portuguese,
  Simplified Chinese, and Taiwan Traditional Chinese at the maintainer's request.
- Update hosted embeddings to Nemotron 3 Embed and regenerate the RAG index with matching vectors.
  Preserve custom model routes and migrate the former NVIDIA default. Codex reviewed the corrected
  endpoint explanation in Spanish, Brazilian Portuguese, and Traditional and Simplified Chinese.

- Correct the course license link, explain local conversation storage and remote AI processing,
  and expose privacy/service links. Use a native modal for Course Assistant keyboard focus.
  Codex reviewed the added Spanish, Brazilian Portuguese and Chinese wording under maintainer authority.

- Show the questions, replies, and model identities in the ReAct preview, and make optional
  model discovery recover from missing matches or a changed connection. Codex reviewed the
  affected Spanish, Brazilian Portuguese, Simplified Chinese, and Traditional Chinese text
  at the maintainer's request.

- Thanks to Vadim Kudlay for reviewing the Taiwan Traditional Chinese localization.
- Thanks to Vadim Kudlay for reviewing the Spanish, Brazilian Portuguese, and Simplified Chinese
  learner guidance for the supported NVIDIA model-role migration and course-wide runtime localization.
- Thanks to Kevin McFall for reviewing the Spanish, Brazilian Portuguese, and Simplified Chinese
  localization source synchronization for the NVIDIA NemoClaw branding correction.
- Thanks to Leo Huang for contributing and reviewing the Simplified Chinese localization.
- Thanks to Vadim Kudlay for reviewing the final Module 3a gateway narrative and localized figure
  captions in English, Spanish, and Brazilian Portuguese.
- Thanks to Vadim Kudlay for reviewing the Spanish and Brazilian Portuguese localization of the
  Guided profile, AI-content disclosure, Module 3 explanation, and Course Assistant layout updates.
- Added lesson-grounded search metadata for the released NemoClaw course, canonical and locale URL
  projection, public-only sitemap generation, preview/source-mirror noindex handling, and a
  discovery-driven AI-content transparency contract covering authored text, figures, and
  runtime-generated media. Repository checks preserve the external human editorial-owner decision.
- Thanks to Vadim Kudlay for reviewing the final Module 3a connection guidance and its Spanish and
  Brazilian Portuguese course-readiness corrections for the aggregate internal integration.
- Thanks to Vadim Kudlay for the four-route Module 3a connection-audit interface feedback.
- Replaced Module 3a's transport controls with a Base URL and Access session check. Pomerium
  metadata uses the launchable's terminal loopback and its WebSockets stay direct; Cloudflare
  metadata uses the approved relay and its terminal can fall back to that relay. The check discovers
  the gateway token through `/api/agent`, verifies both WebSocket paths, then verifies `/healthz`.
- Thanks to Vadim Kudlay for reviewing the Spanish and Brazilian Portuguese browser-session
  availability guidance.
- Thanks to Vadim Kudlay for reviewing the corrected provider-specific connection guidance in
  Spanish and Brazilian Portuguese.
- Made an ephemeral launchable instance identifier uncommittable: the sensitive-content boundary now
  rejects a provisioned instance ID in either supported host family from the tree, the index, and
  proposed history, the remaining real identifier was replaced with synthetic fixtures, and every
  repository-owned publication path carries the same audit directly so a skipped hook cannot publish.
  A read-only trusted-base contribution check also scans proposed Git trees without checking out or
  executing pull-request code. The artifact boundary now resolves a projected `source/` route back
  to the repository file it copies only when their full bytes exactly match, the projection refuses
  to let two sources claim one route, and the pull-request job audits its own built artifact so an
  artifact-only route cannot fail for the first time inside the production deploy.
- Initial public release candidate.
- No public version has been published.
- Retired the repository-owned container/service stack in favor of pinned host-native validation tooling.
- Replaced the duplicated checked-in standalone build with deterministic release-time generation and
  added a compact public entrypoint, agent workflow design note, and repository-prose checks.
- Separated validation, duplicate artifact assembly, attestation, and deployment authority in the
  public workflows; mismatched manifests block provenance, and privileged Pages jobs execute no
  repository-controlled source.
- Thanks to Vadim Kudlay for reviewing the Portuguese and Spanish course updates.
- Thanks to Vadim Kudlay for reviewing the coordinated English, Spanish, and Portuguese
  course entrypoint refresh.
- Thanks to Juan Jose Durillo Barrionuevo for the expert Spanish course translation and developer-language review.
- Refined Spanish runtime labels and course parity while retaining Juan Jose Durillo Barrionuevo's reviewed prose baseline.
- Removed the em-dashes from the Spanish and Portuguese course pages by reorganizing each sentence
  rather than substituting punctuation, following Juan Jose Durillo Barrionuevo's reviewed Spanish
  prose baseline for voice and bullet structure.
- Thanks to Vadim Kudlay for clarifying the CLI comparison and its application defaults.
- Added an optional, history-free relay source projection with parameterized infrastructure,
  request and WebSocket tests, license inventory, and public-source identifier gates.
- Applied initial public-review feedback: centralized the explorer model default, moved trusted
  archive extraction into tested source, normalized internal template names, made CLI
  authentication checks explicit, and upgraded the shipped YAML parser to `js-yaml` 5.2.2.
- Made fork and token checks apply to every discovered GitHub Actions workflow, including newly
  added `.yml` and `.yaml` files.
- Made locale builds and runtime gates discover every same-branch language from validated metadata,
  fail on incomplete declarations, and retire the unused translation-branch compatibility reader.
- Corrected the landing image source to its NVIDIA Build blueprint card and simplified the
  launchable and REST explanations in English, Spanish, and Brazilian Portuguese.
- Thanks to Vadim Kudlay for reviewing the Module 3a English, Spanish, and Portuguese copy and
  figure-fit corrections.
- Moved every translated page to key-based locale resources: typed per-locale JSON values addressed
  by keys derived from the English source, a renderer that builds self-contained static pages before
  publication, and a discovery-first gate that validates the rendered page rather than the JSON
  alone. All fifteen Spanish and fifteen Brazilian Portuguese pages now publish from a resource and
  their duplicated localized HTML is deleted; `overlay_files` is empty in both locales. Twenty-six
  of the thirty pages publish byte-identical output. The Spanish `03a-kickstart` and `03c-always-on`
  pages regain the `<!DOCTYPE html>` their hand-canonicalized overlays had dropped, which takes them
  out of browser quirks mode without changing any translated wording; Portuguese `03a-kickstart`
  adopts two shared-template blank-line placements. Spanish `04b-modern-clis` restores three
  translated `<comando>` tokens to the executable `agent <command>` placeholder. Runnable resources
  now store only comment and string copy: delimiters, regex literals, calls, identifiers, operators,
  and control flow remain authored once in the template. A read-only localization run also holds
  each locale's tracked drift manifest to the manifest its current inputs derive, so
  a generated projection left behind by a schema or input change fails in the fast gate instead of
  at the end of a build. Thanks to Lisa Guo for proposing the approach.
- Widened learner-facing text extraction so reviewed copy can no longer sit outside the translatable
  surface: `*Hint` fields, `fieldHelp` panel bodies, and `.textContent` assignments are covered, two
  name allowlists are gone, and a span scanner keeps runnable `code:` bodies out of translation.
  Spanish question and exclamation balance now ignores a named on-screen `?` glyph and the `?` that
  opens a URL query inside a `code` span, while an unbalanced Spanish question still fails.
- Two English UI fragments on the Spanish `04a-safety` page that the former extractor missed are
  now explicit `untranslated` entries, preserving the reviewed wording while exposing the remaining
  language-review work instead of silently treating it as translated.
- Replaced the fabricated Module 3a gateway-token recovery with the supported
  `openclaw dashboard --no-open` and `openclaw doctor --generate-gateway-token` path, separated the
  gateway token from the launchable access session, retired the presenter relay overrides in favor
  of provider-selected transport, and corrected the Brev launchable link to its `deploy/now` form.
- Thanks to Claude Opus 5 for independently reviewing the Spanish and Brazilian Portuguese Module
  3a launchable and gateway-credential updates.

At release time, move accepted entries under the immutable version tag and keep the remaining work
under `Unreleased`.
