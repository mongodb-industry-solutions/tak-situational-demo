# Architecture decision records

An ADR records a decision that would be expensive to reverse, along with why it
was made, so the next person does not relitigate it. This repo uses the form
described by Michael Nygard: a short Markdown file per decision, numbered and
never renamed.

## When to write one

Write an ADR when a decision constrains future work: a dependency, a data model,
a security boundary, a deployment topology. Do not write one for a choice that
is cheap to undo.

## How to write one

1. Copy the most recent ADR and increment the number. Numbers are never reused,
   even if a decision is superseded.
2. Start it as `Proposed`. Move it to `Accepted` once it is agreed, `Superseded`
   (linking the replacement) if a later decision overturns it, or `Deprecated`
   if it no longer applies but nothing replaced it.
3. Keep it short. The point is the context and the consequences, not a design
   document. Link out for detail.
4. Add a line to the index below and an entry to the changelog.

## Index

| ADR                                           | Title                                    | Status   |
| --------------------------------------------- | ---------------------------------------- | -------- |
| [0001](0001-genymotion-instance-lifecycle.md) | Genymotion instance lifecycle            | Accepted |
| [0002](0002-simulated-device-setup.md)        | Simulated device setup and mission reset | Accepted |
| [0003](0003-one-operator-at-a-time.md)        | One operator at a time                   | Accepted |
