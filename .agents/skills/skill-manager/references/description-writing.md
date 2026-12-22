# Writing a skill description

A description is a short explanation of what the skill is and does. The reader that picks a skill
sees only the name and the description of every skill, so the description is the whole case for
using it. A list of keywords or a patch of neighbor words does not make that case.

## Understand the skill first

Before writing a word, read the skill's role, its rules, what it never does and the quality it
promises. Say in your own words what job it owns, what kind of request it answers and what makes its
result different from a plain answer. When the owner has described the skill, use the owner's
description of its scope. Ask the owner when the scope is unclear; never guess it.

## Rewrite from the skill, never patch the old text

1. Read the skill's `SKILL.md` body first: Role, Does, Does not and the commands. Close the old
   description. Write the new one from what you read.
2. Give every job the skill owns its own sentence. A skill with three jobs gets three sentences,
   each naming the work the way a user asks for it. A job missing from the description is a request
   the reader sends elsewhere.
3. A retry is a new paragraph written again from the skill text. Swapping, adding or dropping a few
   words of the last attempt is a patch. A patch changes nothing the reader can use; do not measure
   it.
4. Never copy the words of a failing query into the description. Describe the work the query asks
   for, in the words of the skill.
5. State what the skill owns that a neighbor could take. Say it as work ("the guard that edits a
   document losslessly"), not as a keyword list.
6. Count the length and the tokens before measuring; the edit must not grow `tokens` over the
   baseline. Cut body text the new description makes redundant.

## Write one paragraph

1. Open with the job and the scope, as what the skill is: "Use for ...". The reader gives the first
   sentence the most weight and often ignores a closing "do not use" list, so a limit that matters
   (a language, a framework, a root, a kind of file) belongs in the first sentences.
2. Name the real work with the words users say: the kinds of request, the files and the tools the
   work touches.
3. Say how the skill works and what bar it holds, in a sentence or two.
4. End with the nearest neighbor skills it does not replace, named as skills.

Stay within 1024 characters. Never add a list of excluded keywords; naming words such as "email" or
"release notes" in an exclusion can attract those very requests.

## Tune from the train failures

Run `bun scripts/evals/index.ts measure <label> <skill> --train`. Each failed id shows the skill the
reader picked instead:

| The reader picked         | Meaning                                          | Fix                                              |
| ------------------------- | ------------------------------------------------ | ------------------------------------------------ |
| Another skill             | That description owns the words of the request   | State the boundary between the two in your scope |
| `NO_SKILL`                | Your description does not name this kind of work | Name the work and the words users use for it     |
| This skill, on a negative | The scope is missing, too late or too vague      | Move the limit to the first sentence             |

Edit only from train failures. The validation split stays hidden and is measured once per edit with
`measure <label> <skill>`.

## When rewriting does not help

If several different rewrites leave the same queries failing, the description is not the cause. Ask
whether the labels match the owner's scope: a query the skill should own may be labelled as a
negative. Change a label only on the owner's decision and record it. Otherwise the competing
description is taking the request: fix the boundary there too, then measure both skills.

## The floor

A trigger rate under 85 percent fails `check` whatever the baseline says, because an agent skips a
skill that does not trigger when it should. A fold, a merge or a rename changes every description
the reader sees, so re-measure the neighbors after one.
