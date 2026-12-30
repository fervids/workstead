# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, please open an issue first so we can agree on the direction.

## Get it running

You need Node.js 22.18 or newer. There is no build step.

```bash
npm install
npm run dev      # demo office on http://127.0.0.1:4780, no OpenCode needed
npm run check    # types and tests
```

- `WORKSTEAD_FRESH=1 npm run dev` shows a new install, with only Nora.
- `WORKSTEAD_PORT=4800 npm run dev` uses another port.
- The demo saves its team as `workstead-mock-<port>.json` in your temp folder. Delete that file to start over.
- Restart the demo after changing a file: the server keeps the page in memory.

To try your copy in OpenCode, add its folder to `~/.config/opencode/opencode.json`:

```json
{ "plugins": ["/path/to/workstead"] }
```

## House rules

- **The office tells the truth.** Working, waiting and error states come from OpenCode events. Breaks and walks are decoration and never look like work.
- **Nothing is sent between agents without a click.**
- **No runtime dependencies.** The plugin uses only Node's own modules, and the page is plain JavaScript.
- **Agent text is untrusted.** Show it with `textContent`, never as HTML.
- **No third-party art.** Most free packs do not allow their files to be shared. See [Art skins](docs/SKINS.md).
- Relative imports end in `.ts`, and types use `import type`: Node runs the files directly.

Please run `npm run check` before you open a pull request, and add a test when you change behaviour.
