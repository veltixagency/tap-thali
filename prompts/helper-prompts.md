# Helper prompts (jab kuch atak jaaye)

## 1. Tests fail ho rahe hain

```text
Some tests failed. Read CLAUDE.md again. Find the root cause of each failing test, fix the CODE (never the test, unless the test itself is wrong and you explain exactly why), then run ALL tests again and give the full report table.
```

## 2. Session beech mein band ho gaya / naya session kholna pada

```text
Read CLAUDE.md, docs/BLUEPRINT.md and the prompt file prompts/0N-*.md for the step we are on (step N). Check git log and git status to see what is already done. Run all tests. Then list: done, not done, failing. Continue ONLY the unfinished parts of step N, then give the full report.
```
(`N` ki jagah step number likho.)

## 3. AI scope se bahar ja raha hai

```text
Stop. That is outside the current step and docs/BLUEPRINT.md. Undo changes that are not part of step N, keep only step N work, run all tests and give the report.
```

## 4. Kuch samajh nahi aaya

```text
Explain what you just built as if I am a beginner: which files matter, what each does in one line, and how data flows from the customer's phone to the owner's dashboard. Use a small example.
```

## 5. Error aaya jo samajh nahi aa raha

```text
Here is the error: <paste error>. Explain in simple words what it means, find the cause, fix it, and run all tests.
```

## 6. Naya client add karna (deploy ke baad)

```text
Read docs/NEW_CLIENT.md and walk me through onboarding a new restaurant called <name> step by step, one action at a time, waiting for me to confirm each step.
```
