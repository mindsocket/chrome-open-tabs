# Evals for the chrome-open-tabs skill

What the terms mean and why the setup is shaped this way. `evals/run.py` runs
both suites; `CLAUDE.md` holds the rules.

## Terms

**Case** — one prompt plus what a good answer must contain. Five, in `evals.json`.

**Arm** — one version of the skill, run against every case. Two arms per run: the
edited SKILL.md and a copy of it from before the edit. Comparing them answers
"did this change help", which stays a live question. Comparing against no skill
answers "is a skill worth having", which stopped being one.

**Tie** — a case both arms pass. The CLI already prints ages, lock state and modes
unasked, so a case an agent can pass by relaying output measures the tool. An
earlier five-case suite scored 23/23 in both arms for exactly that reason.

**Trigger query** — a prompt that should (or shouldn't) make the agent reach for
`chrome-open-tabs`. Six, in `trigger-evals.json`. The runner scores by whether the
command appears in a tool call, not whether the `Skill` tool fired — an agent that
shells straight to the CLI has done the right thing.

## The fixture

Real browser output is machine-specific, leaks history and account emails, and
can't produce the interesting states on demand. `CHROME_OPEN_TABS_FIXTURE` points
at a scenario file and swaps the data source — targeting, `--device` filtering,
staleness maths and rendering stay on the real code path, so a scenario can't
drift from what the tool actually prints.

```bash
CHROME_OPEN_TABS_FIXTURE=evals/scenarios/mixed-devices.json node index.js discover --counts
```

`evals/fixture.js` documents the schema. `scenarios/mixed-devices.json` holds a
fresh device beside a 14-hour-stale one, a fresh-but-empty device, a 110-day
abandoned profile, a locked database, and a profile that fails to read.

## The cases

Each is built around a specific wrong answer that reading the output plainly
would produce.

| Case | The tempting wrong answer |
|---|---|
| `absence-in-stale-snapshot` | "Not open on your phone" — when it's merely unobserved for 14h |
| `fresh-empty-vs-unreadable` | A fresh-and-empty device and an unreadable profile both reported as "nothing open" |
| `overlapping-device-counts` | Summing per-device counts to 7; the unique total is 6 |
| `utc-conversion` | Misreading `lastSynced`; a 14h sync reported as "about a day" |
| `locked-db-hides-devices` | Passing local Brave tabs off as the other machine's |
