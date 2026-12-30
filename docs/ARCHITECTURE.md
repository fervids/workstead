# How Workstead works

Workstead is one OpenCode plugin with its own small web server. OpenCode loads the TypeScript files as they are, so there is no build step.

```
OpenCode host (v2.7)                              Workstead plugin
┌──────────────────────────┐   ctx.event.subscribe()  ┌─────────────────────────┐
│ session.prompt/create/…  │ ───────────────────────► │ src/store.ts (reducer)  │
│ permission.reply         │ ◄─────────────────────── │ src/server.ts (node:http)│
│ session.form.reply       │   POST /api/chat|control │  UI + SSE /api/events   │
└──────────────────────────┘                          └───────────┬─────────────┘
                                                                  │ http://127.0.0.1:4780
                                                              web/ (vanilla JS, no build)
```

One OpenCode process can hold several projects and loads the plugin once for each. They all share one office: `src/host.ts` merges their events, and sends every message or decision back through the project it belongs to. When the plugin reloads, the new version takes over the projects of the old one and closes it.

The page gets the whole state once and then again after every change, over server-sent events. That state holds names, short status texts and counts. Full messages are only fetched for the conversation you open.

## Files

- `src/plugin.ts` — `{ id: "workstead", setup(ctx) }`. Reads options, starts the server, seeds known sessions from `ctx.session.list`, folds events into the store, cleans up on unload.
- `src/store.ts` — pure reducer. v2 events (`session.*`, `execution.*`, `text.*`, `tool.*`, `permission.*`, `form.*`) become a desk snapshot; a monotonic clock keeps "most recent session" deterministic.
- `src/feed.ts` — the last 100 things that happened, without any message text.
- `src/server.ts` — static UI, `GET /api/state`, `GET /api/events` (SSE), `GET /api/feed`, `GET|POST /api/team`, `GET /api/messages?sessionID=`, `GET /api/conversations?seat=`, `POST /api/chat`, `POST /api/control`, `POST /api/handoff`, `GET|POST /api/employees`, `POST /api/employees/draft`, `POST /api/project`, `POST /api/projects`, `GET /api/folders` (only on loopback), `GET /api/skins` + `/skins/<id>/<file>`.
- `src/skins.ts` — optional local art skin manifests (`skins/<id>/manifest.json` + atlas PNG); the procedural look is the default and nothing third-party is bundled.
- `src/staff.ts` — who works in a new office: only Nora, the lead developer. `scripts/demo-team.ts` is the larger team of the demo and the tests.
- `src/roster.ts` — who works here, their looks and desks, saved as one JSON file. `src/host.ts` registers hired people and chosen models through `ctx.agent.transform`.
- `src/describe.ts` — writes a specialization from a job title. `src/folders.ts` — lists folders for "Add a project".
- `web/` — `index.html`, `style.css`, `app.js` (SSE state, chat panel, ask cards, needs-you queue, handoff flow, skin picker), `feed.js` (activity feed), `projects.js` (switcher), `people.js` (team list, hire and edit window), `names.js` (random names), `looks.js` (how characters look), `team.js` (ask the team), `markdown.js` (formatting in agent text) plus `sim.js` (tile map, BFS pathfinding, pure character state machine), `decor.js` (walls, windows, floor, furniture and lights, all code-drawn) and `room.js` (512×400 canvas: people, desks, day/night, skin frames). All agent text is written with `textContent`.
- `scripts/mock-ctx.ts` / `scripts/mock.ts` — fake OpenCode host (also used by the tests) and the demo scenario. `scripts/import-studio08.ts` (`npm run skin:studio08`) converts the Studio 08 sample into a local skin.

OpenCode API used (all from `@opencode/plugin@2.7.0`): `session.list`, `session.create`, `session.prompt`, `session.context`, `session.interrupt`, `session.compact`, `session.form.reply`, `session.form.cancel`, `session.switchModel`, `permission.reply`, `event.subscribe`, `agent.transform`, `model.list`, `model.default`, `experimental.generate.text`.

## Behaviour of OpenCode 2.7 worth knowing

- The name of a tool only arrives in `session.tool.input.started`, before the call itself.
- A session can finish while its subagent is still working. It wakes up again when the result is in.
- OpenCode does not always unload the old copy of a plugin after a reload.
- Plugins are also loaded for OpenCode's own configuration folders, which are not projects. Workstead skips those.
- In permission rules the last match wins, and shell commands are allowed unless a rule says otherwise.
