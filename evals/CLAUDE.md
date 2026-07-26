# Rules for the chrome-open-tabs evals

Two suites, both run on demand — never automatically, they cost real money.

**Capability** — does the skill change the answer. `python evals/run.py`, cases in
`evals.json`. Run after editing SKILL.md (`--compare HEAD` to measure the edit),
after changing CLI output, and on a new model (`--model`) since answers are what
shifts between models.

**Triggering** — does the agent reach for the tool when it should. `python evals/run.py --trigger`,
queries in `trigger-evals.json`. Run after editing the `description` frontmatter,
and on a new model. Editing the skill *body* cannot change triggering — only name
and description are in scope when Claude decides.

Each query runs 3 times by default, because the decision is stochastic and one
pass shows a query *can* go the right way, not that it does.

A near-miss query that sends the agent exploring for minutes before it happens to
try `chrome-open-tabs` is not a triggering failure — that's the agent ruling out a
source, not reaching for one. Watching for it is expensive and the signal is
noisy. The runner stops as soon as the tool fires; for negatives it waits out the
deadline, which is the cost of not knowing in advance.

`README.md` is the rationale.

- Never commit eval output, workspace, or skill edits made while iterating.
- No PII in scenarios. `example.com`/`example.org` and invented device names.
- The comparison is old skill vs new skill.
- A case both arms pass is measuring the CLI. Assertions must demand judgement
  the tool's output cannot supply.
- The fixture swaps the data source only. Never stub rendering.
