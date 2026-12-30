<p align="center"><img src="assets/logo.png" alt="Workstead: where your agents get to work" width="560"></p>

<p align="center">
  <a href="https://github.com/fervids/workstead/actions/workflows/check.yml"><img src="https://github.com/fervids/workstead/actions/workflows/check.yml/badge.svg" alt="Check status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
</p>

Workstead is a plugin for [OpenCode](https://opencode.ai) that puts your AI agents in one small pixel office. You see who is working, talk to them directly, approve what they ask for and pass work from one to the next, all from a page in your browser.

![The office: a team at their desks, with projects on the left and a chat on the right](docs/images/office.png)

## Install

You need **OpenCode 2.7**. Workstead was built and tested with 2.7.0 and does not support OpenCode 1.x.

### Let OpenCode install it

Paste this into OpenCode:

```text
Install the Workstead plugin for me (https://github.com/fervids/workstead) and give me the link to open it.

1. Run `opencode --version`. If it is older than 2.7, stop and tell me to update OpenCode first. If the command is not found, skip this step.
2. Run `opencode plugin add github:fervids/workstead`. If the command is not found, add "github:fervids/workstead" to the "plugins" list in my global OpenCode config, which is opencode.json or opencode.jsonc in ~/.config/opencode. Create opencode.json if neither exists. Keep everything else in the file as it is.
3. Wait 10 seconds, then request http://127.0.0.1:4780/api/state. Workstead is running if the answer is JSON with a "staff" list.
4. If another program answers on port 4780, change the plugin entry to { "package": "github:fervids/workstead", "options": { "port": 4790 } } and check port 4790 the same way.
5. Do not restart or stop OpenCode yourself, because that would end this conversation. If Workstead is still not running, tell me to restart OpenCode and then open the link.

Finish with the link on a line of its own: http://127.0.0.1:4780, or with the other port if you changed it.
```

### Install it yourself

```bash
opencode plugin add github:fervids/workstead
```

Open a project in OpenCode and go to **<http://127.0.0.1:4780>**. If the page does not open, restart OpenCode.

### First steps

A new office has one person in it: **Nora**, your lead developer. Click her and type. Then press **+ Hire** to build the rest of your team.

To update, run `opencode plugin update`. To remove it, run `opencode plugin remove github:fervids/workstead`.

## What you can do

**Hire a team.** Type a job and Workstead writes the specialization and instructions for you, or start from a ready-made job. You choose the name, the look and the model. You can also give a desk to an agent you already have, and generate new instructions for anyone later under Edit. Every project has its own team, with room for twelve.

<img src="docs/images/hire.png" alt="Hiring someone: look, job, instructions and model" width="560">

**Talk to anyone.** Click a character and type. It is a real OpenCode session, so the same conversation is in OpenCode too. Earlier conversations stay in the list above the chat.

**Answer in one place.** Approvals and questions from every project wait in one queue, oldest first. You can allow, reject, answer or stop without leaving the office.

<img src="docs/images/approval.png" alt="Kai asks to run npm install, with Allow once, Always allow and Reject" width="360">

**Pass work on.** Send someone's report to a colleague, after editing exactly what they will receive. Or ask several people the same question and compare their answers. Agents never message each other without your click.

**Keep an eye on things.** The activity feed sums up what happened while you were away. Usage shows cost and tokens per person, and warns when a conversation is getting full.

**Enjoy the office.** Idle people get coffee, play foosball or pet the cat, and the light follows your clock. That part is only for fun: working, waiting and error always come from the real session. Turn on "reduce motion" in your system to keep everyone seated.

## Approvals: read this first

OpenCode lets agents run shell commands **without asking** unless you tell it otherwise. If you want to approve commands in the office, add this to `~/.config/opencode/opencode.json`:

```json
{
  "permissions": [{ "action": "shell", "resource": "*", "effect": "ask" }]
}
```

In the OpenCode desktop app, also turn off **Settings → General → Auto-accept permissions**. While it is on, OpenCode approves everything before you can see it. Workstead shows a notice when that happens.

## Privacy and security

- Workstead has no account and no tracking, and sends nothing anywhere itself. Your agents use the model providers you set up in OpenCode, and so does writing instructions for someone.
- The office can only be opened on your own computer. **There is no sign-in**, so keep it that way: anyone who can open the office can give your agents work and approve commands.
- Your teams and project list are saved in `~/.config/workstead/office.json`. Conversations stay in OpenCode.

Found a security problem? See [SECURITY.md](SECURITY.md).

## Settings

Everything works without settings. To change one, use the longer form in `opencode.json`:

```json
{
  "plugins": [
    { "package": "github:fervids/workstead", "options": { "port": 4800 } }
  ]
}
```

| Option | Default | What it does |
|---|---|---|
| `port` | `4780` | Port of the office page |
| `privacy` | `"full"` | `"minimal"` hides messages, titles, paths and costs, for example while sharing your screen |
| `dataFile` | `~/.config/workstead/office.json` | Where teams and projects are saved |
| `host` | `127.0.0.1` | Address to listen on. See the warning above before you change it |
| `debug` | `false` | Writes the first 400 OpenCode events to your temp folder. They can contain parts of your conversations |

Each one can also be set as an environment variable: `WORKSTEAD_PORT`, `WORKSTEAD_PRIVACY`, `WORKSTEAD_DATA`, `WORKSTEAD_HOST`, `WORKSTEAD_DEBUG`.

The furniture can be replaced with an art pack of your own: see [Art skins](docs/SKINS.md).

## If something is wrong

| You see | Try |
|---|---|
| The page does not open | Check that a project is open in OpenCode, and that `opencode plugin list` shows `workstead`. Another program may use port 4780: set a different `port`. |
| Nobody ever asks for approval | See [Approvals](#approvals-read-this-first). |
| Someone cannot answer, or their instructions come out generic | OpenCode needs a working model. Check that you can chat in OpenCode itself. |
| A second OpenCode does not show up | One office belongs to one running OpenCode. The first one keeps the port. |

Still stuck? [Open an issue](https://github.com/fervids/workstead/issues).

## Try it without OpenCode

The demo runs a pretend team in your browser. It needs [Node.js](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/fervids/workstead
cd workstead
npm install
npm run dev
```

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to work on Workstead, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) how it is built. Ideas that are not built yet are in the [roadmap](docs/ROADMAP.md).

## Credits and license

Workstead is [MIT licensed](LICENSE). The office is drawn in code. The heading font is [Pixelify Sans](https://github.com/eifetx/Pixelify-Sans), under the [SIL Open Font License](web/fonts/OFL.txt). The idea started with [opencode-pixel-office](https://github.com/gingerthighs/opencode-pixel-office).

Workstead is an independent project and is not made by or affiliated with the OpenCode team.
