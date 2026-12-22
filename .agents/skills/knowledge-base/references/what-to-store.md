# What the private knowledge base holds

Read this before you save a record, distill a finished plan, or sweep the knowledge base.

## Why a knowledge base exists

A new session starts with no memory. The knowledge base carries a lesson from one session to the
next so the same cause is not found twice. It is not a log and not an archive. Every extra record
makes the next search slower and the next answer less certain, so it stays small and current.

## What goes in

A record holds one durable lesson. It answers four questions for a reader who has no context:

- **Why:** the cause of a problem, or the reason behind a decision.
- **When:** the situation in which it applies, so the reader can tell if it is theirs.
- **How:** the exact command, contract or steps to act on it.
- **Evidence:** the date, the command or file, and the result that showed it is true. A decision, a
  root cause, a contract, a practice and a worked case are all lessons. A reader two weeks later
  must be able to follow the chain of thought without asking anyone.

## What stays out

- Plans, step lists, progress, task status and chat.
- Anything a reader can read from the code or the documents.
- Measurements and counts that go stale. Keep the rule they proved, not the number.
- Secrets, personal data and guesses.
- Names of things that no longer exist. Write with current names only.
- History: what a thing used to be, what replaced it, dated change notes and chronologies. State
  only what is true now; rename, merge or trash instead.

## Shape of a record

- The title states the lesson as a claim. The description says when to read it.
- The body has a short situation, the cause or reason, the practice, and the evidence.
- One lesson per record, at most 40 lines. If a record needs more, split it.

## Where to file

- **Scope:** the project the session works in. Run `scope <kb-root>` from that project folder and
  use the scope it prints. Use `shared` only for a lesson that helps in every project.
- **Subject folder:** inside the scope, choose the folder by the purpose of the content, the
  question a reader asks when they look for it. The source, the session and the date never decide
  it.
- **Background:** link to a record that gives background; never copy it.

## When to write, update or retire

- **A lesson was learned:** search first. If a record owns it, update that record. If none does,
  write a new one. If a record only gives background, link to it.
- **Something was renamed, moved or retired:** search the old name and fix every record that uses
  it, in the same change.
- **A plan finished:** run `distill-plan`, rewrite each lesson as a record of the current state,
  write it, then retire the plan. The plan text is never stored.
- **Two records cover the same lesson:** keep the better one, merge what the other adds, and move
  the other to the trash with the reason.
- **A record describes something that is gone:** rewrite it for what exists now, or move it to the
  trash.

## How to write

Use `capture` for one record and `reconcile` for several. Both ask for the scope, the type, the
title, the description, the tags, the body and the evidence. See the contract for the request.

## The test of a good record

Read it as a stranger. If you can say why it happened, when it applies, how to act and how to check
it, keep it. If not, rewrite it or drop it.
