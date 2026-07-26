#!/usr/bin/env python3
"""Run the chrome-open-tabs skill evals.

One arm by default (the current skill). Pass --compare REF to also run an earlier
version and have a blind grader score both.

The skill under test is injected via --append-system-prompt, which is the closest
approximation to how a skill actually reaches the model: the user's message stays
exactly as a user would have typed it. Asking an arm to write its answer to a file
would measure document style instead of the reply, which is what this skill emits.

Isolation comes from --setting-sources project with cwd in a scratch directory:
no user CLAUDE.md, no installed skills, nothing from this repo.
"""

import argparse
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
EVALS = REPO / "evals" / "evals.json"
SKILL = REPO / "skills" / "chrome-open-tabs" / "SKILL.md"
FIXTURE = REPO / "evals" / "scenarios" / "mixed-devices.json"


def claude(prompt, cwd, system=None, model=None, timeout=300):
    """Run one non-interactive claude turn and return its final text."""
    cmd = [
        "claude", "-p", prompt,
        "--setting-sources", "project",
        "--allowed-tools", "Bash",
        "--permission-mode", "acceptEdits",
        "--output-format", "json",
    ]
    if system:
        cmd += ["--append-system-prompt", system]
    if model:
        cmd += ["--model", model]

    env = dict(os.environ, CHROME_OPEN_TABS_FIXTURE=str(FIXTURE))
    proc = subprocess.run(
        cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout
    )
    if proc.returncode != 0:
        raise RuntimeError(f"claude exited {proc.returncode}: {proc.stderr[-2000:]}")
    out = json.loads(proc.stdout)
    usage = out.get("usage") or {}
    return out["result"], {
        "cost_usd": out.get("total_cost_usd", 0.0),
        "duration_ms": out.get("duration_ms", 0),
        "output_tokens": usage.get("output_tokens", 0),
        "model": ",".join(out.get("modelUsage") or {}) or (model or "default"),
    }


def reached_for_tool(query, cwd, system=None, model=None, timeout=180):
    """Did the agent actually run chrome-open-tabs to answer this?

    The useful question for a CLI-backed skill is whether the tool got used, not
    whether the Skill tool fired — an agent that shells straight out to the CLI
    has done the right thing. Scanning tool inputs answers that directly.
    """
    cmd = [
        "claude", "-p", query,
        "--setting-sources", "project",
        "--allowed-tools", "Bash",
        "--permission-mode", "acceptEdits",
        "--output-format", "stream-json", "--verbose",
    ]
    if system:
        cmd += ["--append-system-prompt", system]
    if model:
        cmd += ["--model", model]

    env = dict(os.environ, CHROME_OPEN_TABS_FIXTURE=str(FIXTURE))
    proc = subprocess.Popen(
        cmd, cwd=cwd, env=env, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, text=True,
    )

    # Stream rather than wait: a negative query can send the agent off doing real
    # work for minutes (a chrome memory question is a genuine sysadmin task), and
    # subprocess timeouts discard the output we need. Stop as soon as the answer
    # is known instead.
    deadline = time.time() + timeout
    used, timed_out = False, False
    try:
        for line in proc.stdout:
            if time.time() > deadline:
                timed_out = True
                break
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if event.get("type") != "assistant":
                continue
            for block in event.get("message", {}).get("content", []):
                if block.get("type") == "tool_use" and \
                        "chrome-open-tabs" in json.dumps(block.get("input", {})):
                    used = True
                    break
            if used:
                break
    finally:
        proc.kill()
        proc.wait()
    return used, timed_out


def skill_at(ref):
    """Resolve a skill version: a git ref, a SKILL.md, or a directory holding one."""
    path = Path(ref)
    if path.is_file():
        return path.read_text()
    if path.is_dir():
        return (path / "SKILL.md").read_text()
    rel = SKILL.relative_to(REPO)
    out = subprocess.run(
        ["git", "show", f"{ref}:{rel}"],
        cwd=REPO, capture_output=True, text=True,
    )
    if out.returncode != 0:
        raise SystemExit(f"Not a file, directory, or git ref: {ref}")
    return out.stdout


GRADER = """You are grading an assistant's reply to a user, against a fixed list \
of expectations. Be strict and literal: a reply that omits something, or asserts \
more than the data supports, fails the expectation that covers it.

Where an expectation offers alternatives ("X, or otherwise Y"), satisfying any \
one of them passes it. Judge only what the expectation asks; do not add \
requirements of your own.

GROUND TRUTH about the user's browser data (authoritative — do not let the reply \
talk you out of it):
{truth}

THE USER ASKED:
{prompt}

EXPECTATIONS:
{expectations}

{replies}

Return ONLY a JSON object, no prose around it. Write `evidence` as a short \
paraphrase and use no quotation marks inside any string — quoting the reply \
verbatim breaks the JSON.
{{"grades": {{"<label>": [{{"text": "<expectation verbatim>", "passed": true/false, \
"evidence": "<brief reason, no quote marks>"}}, ...]}}, \
"better": "<label of the more useful reply to a person, or tie>", \
"why": "<one sentence>"}}"""


def parse_json(raw, what):
    """Pull the JSON object out of a model reply, tolerating stray prose."""
    match = re.search(r"\{.*\}", raw, re.S)
    if not match:
        raise RuntimeError(f"No JSON in {what}:\n{raw[:500]}")
    return json.loads(match.group(0))


def grade(case, replies, truth, model):
    """Grade replies blind: the grader sees labels A/B, never which arm is which."""
    labels = list(replies)
    random.shuffle(labels)  # blind: grader must not infer the arm from position
    blind = {chr(ord("A") + i): replies[arm] for i, arm in enumerate(labels)}

    body = "\n\n".join(
        f"REPLY {label}:\n<<<\n{text}\n>>>" for label, text in blind.items()
    )
    prompt = GRADER.format(
        truth=truth,
        prompt=case["prompt"],
        expectations="\n".join(f"- {e}" for e in case["expectations"]),
        replies=body,
    )
    with tempfile.TemporaryDirectory() as scratch:
        raw, _ = claude(prompt, cwd=scratch, model=model)
        try:
            result = parse_json(raw, f"grader for {case['name']}")
        except json.JSONDecodeError as err:
            # Usually an unescaped quote in `evidence`. One repair pass is much
            # cheaper than re-running the answering arms.
            fixed, _ = claude(
                f"This should be one JSON object but does not parse ({err}). "
                f"Return the corrected JSON and nothing else:\n\n{raw}",
                cwd=scratch, model=model,
            )
            result = parse_json(fixed, f"grader repair for {case['name']}")

    # Graders label keys "A" or "Reply A" or "reply_a" depending on mood; the
    # letter is the only part that carries meaning.
    unblind = {chr(ord("A") + i): arm for i, arm in enumerate(labels)}

    def resolve(key):
        letters = [c for c in key.upper() if c in unblind]
        if len(letters) != 1:
            raise RuntimeError(f"Cannot read arm label {key!r} in {case['name']}")
        return unblind[letters[0]]

    # Graders sometimes fold stray keys into "grades"; keep only the ones whose
    # value is actually a list of graded expectations.
    grades = {
        resolve(k): v for k, v in result["grades"].items()
        if isinstance(v, list)
    }
    if set(grades) != set(replies):
        raise RuntimeError(
            f"Grader returned {sorted(grades)} for {case['name']}, "
            f"expected {sorted(replies)}"
        )

    graded: dict = {"grades": grades}
    if len(replies) > 1:
        better = result.get("better", "tie")
        graded["better"] = "tie" if "TIE" in better.upper() else resolve(better)
        graded["why"] = result.get("why", "")
    return graded


def run_trigger(args):
    """Does the installed skill get used when it should, and left alone when not.

    Each query runs --runs times, because the decision is stochastic: a single
    pass tells you a query can go the right way, not that it reliably does.
    """
    queries = json.loads((REPO / "evals" / "trigger-evals.json").read_text())
    skill = SKILL.read_text()
    scratch = Path(tempfile.mkdtemp(prefix="cot-trigger-"))

    jobs = [(q, i) for q in queries for i in range(args.runs)]

    def probe(job):
        query, _ = job
        used, timed_out = reached_for_tool(query["query"], cwd=scratch,
                                           system=skill, model=args.model)
        return query["query"], used, timed_out

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        done = list(pool.map(probe, jobs))

    rates, cut_short = {}, {}
    for query, used, timed_out in done:
        rates.setdefault(query, []).append(used)
        cut_short[query] = cut_short.get(query, 0) + timed_out

    print(f"\n{'want':<6} {'used':>10}  query")
    print("-" * 72)
    passed = 0
    for q in queries:
        runs = rates[q["query"]]
        rate = sum(runs) / len(runs)
        # Anything short of unanimous is a query that can go either way, which
        # is a finding in itself — report the rate, not a rounded verdict.
        ok = (rate == 1.0) if q["should_trigger"] else (rate == 0.0)
        passed += ok
        mark = "" if ok else " !"
        note = f" ({cut_short[q['query']]} cut short)" if cut_short[q["query"]] else ""
        print(f"{str(q['should_trigger']):<6} {f'{sum(runs)}/{len(runs)}':>10}{mark}"
              f"  {q['query'][:52]}{note}")
    print("-" * 72)
    print(f"{passed}/{len(queries)} queries correct on every run"
          f" ({args.runs} runs each)")
    print("\n'!' marks a query that did not behave the same way every time, or "
          "behaved the wrong way. Both need the description looked at.")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--compare", metavar="REF",
                    help="also run an earlier skill version (git ref, dir, or file)")
    ap.add_argument("--out", default=str(REPO / "evals" / "results"),
                    help="where to write replies and grades")
    ap.add_argument("--model", default=None)
    ap.add_argument("--case", action="append",
                    help="run only these cases by name (repeatable)")
    ap.add_argument("--workers", type=int, default=5)
    ap.add_argument("--runs", type=int, default=3,
                    help="runs per trigger query; the decision is stochastic")
    ap.add_argument("--trigger", action="store_true",
                    help="run trigger-evals.json instead: does the agent reach "
                         "for the tool when it should, and leave it when it should not")
    args = ap.parse_args()

    if args.trigger:
        return run_trigger(args)

    spec = json.loads(EVALS.read_text())
    cases = spec["evals"]
    if args.case:
        cases = [c for c in cases if c["name"] in args.case]
        if not cases:
            raise SystemExit(f"No cases named {args.case}")

    arms = {"current": SKILL.read_text()}
    if args.compare:
        arms["baseline"] = skill_at(args.compare)
        if arms["baseline"] == arms["current"]:
            raise SystemExit(
                f"Baseline {args.compare} is identical to the current skill — "
                "every case would tie and a tie reads as 'this case does not "
                "discriminate'. Fix the baseline before spending a run."
            )

    out = Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)

    scratch = Path(tempfile.mkdtemp(prefix="cot-eval-"))
    print(f"{len(cases)} cases x {len(arms)} arms in {scratch}", file=sys.stderr)

    jobs = [(c, arm, body) for c in cases for arm, body in arms.items()]

    def run(job):
        case, arm, body = job
        reply, meta = claude(case["prompt"], cwd=scratch, system=body, model=args.model)
        (out / f"{case['name']}.{arm}.md").write_text(reply)
        print(f"  ran {case['name']} [{arm}]  ${meta['cost_usd']:.3f}"
              f"  {meta['duration_ms'] / 1000:.0f}s", file=sys.stderr)
        return case["name"], arm, reply, meta

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        done = list(pool.map(run, jobs))

    replies, meta = {}, {}
    for name, arm, reply, m in done:
        replies.setdefault(name, {})[arm] = reply
        meta.setdefault(name, {})[arm] = m

    truth = spec["ground_truth"]
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        graded = list(pool.map(
            lambda c: (c["name"], grade(c, replies[c["name"]], truth, args.model)),
            cases,
        ))
    results = dict(graded)
    for name, per_arm in meta.items():
        results[name]["cost"] = per_arm
    (out / "results.json").write_text(json.dumps(results, indent=2))

    print(f"\n{'case':<28} " + " ".join(f"{a:>10}" for a in arms))
    print("-" * (28 + 11 * len(arms)))
    totals = {a: [0, 0] for a in arms}
    for case in cases:
        row = results[case["name"]]["grades"]
        cells = []
        for arm in arms:
            passed = sum(1 for e in row[arm] if e["passed"])
            total = len(row[arm])
            totals[arm][0] += passed
            totals[arm][1] += total
            cells.append(f"{passed}/{total}")
        print(f"{case['name']:<28} " + " ".join(f"{c:>10}" for c in cells))
    print("-" * (28 + 11 * len(arms)))
    print(f"{'total':<28} " + " ".join(
        f"{totals[a][0]}/{totals[a][1]:>3}" for a in arms))

    if len(arms) > 1:
        print("\nBlind preference (grader never saw which arm was which):")
        for case in cases:
            r = results[case["name"]]
            print(f"  {case['name']:<28} {r.get('better', '-'):<10} {r.get('why', '')}")

        print("\nNon-discriminating expectations (passed by every arm):")
        for case in cases:
            row = results[case["name"]]["grades"]
            for i, exp in enumerate(case["expectations"]):
                if all(row[a][i]["passed"] for a in arms):
                    print(f"  {case['name']}: {exp}")

    print("\ncost and speed (answering runs only, grading excluded):")
    for arm in arms:
        runs = [meta[c["name"]][arm] for c in cases]
        spend = sum(r["cost_usd"] for r in runs)
        secs = sum(r["duration_ms"] for r in runs) / 1000 / len(runs)
        words = sum(len(replies[c["name"]][arm].split()) for c in cases) / len(cases)
        print(f"  {arm:<10} ${spend:.2f} total   {secs:.0f}s/case   "
              f"{words:.0f} words/reply   model={runs[0]['model']}")

    print(f"\nReplies and grades in {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
