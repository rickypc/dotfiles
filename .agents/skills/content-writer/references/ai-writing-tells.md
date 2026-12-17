---
name: ai-writing-tells
description: >-
  The owned AI-writing catalog: all 26 humanizer patterns with their tells and repairs, the
  Wikipedia "Signs of AI writing" field guide condensed for general prose review, and the
  responsible-interpretation rules of the Lynote AI text detector. Read it when drafting, rewriting,
  or reviewing prose that must not read as machine-generated.
---

# AI Writing Tells Reference

Two independent sources, merged. The Humanizer patterns are numbered strongest first, by how rarely
a careful writer would use one on purpose: patterns 1 to 5 justify an edit on one sighting, and a
pattern marked weak alone needs other tells in the same passage before acting. The Wikipedia list is
a descriptive field guide, not a rule set: it is less useful for non-informational writing, and its
markup, citation, and comment indicators do not apply outside a wiki.

Word habits change with every model release; the structural habits persist, so they lead the list.
The 26 patterns fall into six families:

| Family                                   | Patterns | Root cause                                                     |
| ---------------------------------------- | -------- | -------------------------------------------------------------- |
| A. Staging instead of stating            | 1-5      | The sentence signals importance instead of adding a fact       |
| B. Rhythm by rule                        | 6-11     | Triads, dashes, and shapes applied whether or not meaning asks |
| C. Inflation and borrowed authority      | 12-18    | Ordinary facts dressed as pivotal or expert-backed             |
| D. Formatting by rule                    | 19-21    | Bold, title case, and curly quotes applied to every item       |
| E. Leftovers from the chat and the draft | 22-25    | Chat wrappers and drafting moves never meant for the reader    |
| F. Writing for the wrong reader          | 26       | A reply re-explains background the reader already has          |

## A. Staging instead of stating

Act on one sighting. These are the strongest and most frequent tells in current model prose.

### 1. Not X but Y

The negative half names something no one claimed, so the positive half sounds larger. State the
point directly. Keep a contrast only when the negative half corrects a belief the reader actually
holds, or when both halves carry information.

- Watched forms: `not X but Y`; `not just`, `not only`, or `not merely X, but Y`;
- `it's not X, it's Y`; the reversed `X rather than Y`; the same contrast split across sentences; a
  clipped negative tail.
- Repair: rewrite as the claim, not as the contrast.

### 2. One-line closers and dramatic fragments

The line asks the reader to pause on a claim instead of adding to it. Cut a closer that repeats,
including one that explains an example the reader just saw. Keep it when it adds a fact or
consequence the example does not show.

- Watched forms: a one-sentence paragraph restating the paragraph before it;
  `That is the real win.`; `That distinction matters.`; `Read that again.`; `Let that sink in.`; the
  same closer after several sections; a sentence after an example, scene, or number that names what
  it showed; a row of fragments; one word in ALL CAPS or with periods between words.
- Repair: delete the repeated line, or merge the fragment row into a sentence with a specific claim.

### 3. Sayings that sound deep

An ordinary point is dressed as a hidden truth or an aphorism, and the dressing adds no detail.

- Watched forms: `the real question is`; `at its core`; `in reality`; `what really matters`;
  `fundamentally`; `the deeper issue`; `the heart of the matter`; `X is the Y of Z`;
  `X becomes a trap`; `X is not a tool but a mirror`; `the language of`, `the currency of`,
  `the architecture of`.
- Repair: replace the saying with the specific claim.

### 4. Staged run-up before the point

The writer announces the point or stages a moment of candor instead of making the point. Remove the
run-up, not just its tone. `The part` in place of a named thing does the same work.

- Watched forms: `Let's dive in`, `let's explore`, `let's break this down`,
  `here's what you need to know`, `without further ado`, `heads up`, `quick note`,
  `Here's the thing`, `Let's be honest`, `Real talk`; `the hard part is`;
  `the part that matters is`; `the part worth X`.
- Repair: name the thing and state it directly. Leave a literal part alone, such as one part of a
  multipart upload.

### 5. Arguing with no one

The text answers an objection or rejects an option that appears nowhere else, usually a leftover
from an earlier draft. Remove the defense; if it holds a real claim, state the claim.

- Watched forms: `This isn't (mainly) about`; `I'm not saying`; `To be clear`; `Don't get me wrong`;
  `Some might say... but`; `A tempting approach would be`; `One might be tempted to`;
  `An obvious approach would be`; `You might think... but`.
- Repair: delete the fake objection. Keep an objection the text attributes or answers in full.

## B. Rhythm by rule

### 6. Forced triads

Ideas arrive in threes to sound complete, whether the meaning has three parts or not. The tell can
be one sentence, three parallel examples, or three short facts followed by a lesson.

- Repair: merge examples, develop the strongest one, or vary the structure. Keep three real items
  when the meaning needs three.

### 7. Repeated sentence openings

Several sentences in a row start with the same subject. Merge the sentences, change the subject, or
begin with the action. Do not ban the repeated word; a writer also repeats an opening on purpose for
rhythm, as in `She came. She saw. She conquered.`

### 8. Dashes as the universal connector

A dash lets the writer skip choosing how two clauses relate, so a model reaches for it everywhere.
Many editors and journalists also use dashes, so one dash is weak alone; a text full of them is not.

### 9. Stacked qualifiers

Repeated editing stacks qualifiers until every claim sounds uncertain, usually to soften an earlier
overstatement rather than to report real doubt. Weak alone.

- Watched forms: `to be fair`; `it's also possible`; `could potentially`; `might arguably`;
  `in some cases it may`; `this is an inference`.
- Repair: keep a qualifier only when the source supports it and the meaning needs it. Keep scope
  statements, legal and safety notices, and real corrections.

### 10. Hyphenated pairs everywhere

Compound modifiers keep their hyphen in every position. Keep the hyphen before a noun
(`a high-quality report`) and drop it after the noun (`the report is high quality`). Words the
dictionary always hyphenates, such as `third-party`, keep it everywhere. Weak alone.

### 11. Passive voice and missing subjects

The text hides who acts or drops the subject. Use active voice when it makes the actor and action
clearer. Weak alone.

## C. Inflation and borrowed authority

### 12. Overused AI words

Models use these words far more often than people do, especially in clusters. These are tells
wherever they appear.

`Actually`, `additionally`, `align with`, `bolstered`, `crucial`, `deep dive`, `delve`, `enduring`,
`enhance`, `garner`, `gate`/`gating` (figurative), `highlight` (verb), `interplay`,
`intricate`/`intricacies`, `key` (adjective), `landscape` (abstract noun), `meticulous`, `pivotal`,
`quietly`, `robust` (figurative), `showcase`, `tapestry` (abstract noun), `testament`.

### 13. Inflated significance

An ordinary detail is said to mark a change, prove a legacy, or promise a future. Keep the fact and
drop the significance. End on the last concrete fact, or on real plans if the source states them.

- Watched forms: `stands as a testament`; `a pivotal or crucial moment`; `plays a key role`;
  `setting the stage for`; `evolving landscape`; `indelible mark`;
  `Despite these challenges... continues to thrive`; the stock sections `Challenges and Legacy`,
  `Future Outlook`, `Awards and recognition`.

### 14. Vague connection or association

The text says two things are connected without saying how. Name the relationship. If the
relationship is unknown, keep the vague wording.

- Watched forms: `associated with`, `in association with`, `connected to`, `in connection with`,
  `linked to`, `tied to`.

### 15. Shallow -ing phrases

An -ing phrase is bolted onto a simple fact to make it sound deeper. Attaching it to a named source
does not make it true. Keep the -ing phrase only when the source supports what it claims.

- Watched forms: `highlighting`, `underscoring`, `emphasizing`, `ensuring`, `reflecting`,
  `symbolizing`, `contributing to`, `cultivating`, `fostering`, `encompassing`, `showcasing`.

### 16. Sales language

The text reads like an advertisement, especially for places, culture, products, or organizations.
State what the thing is.

- Watched forms: `rich` (figurative), `profound`, `exemplifies`, `commitment to`, `natural beauty`,
  `nestled`, `in the heart of`, `groundbreaking` (figurative), `renowned`, `featuring`,
  `diverse array`, `breathtaking`, `must-visit`, `stunning`.

### 17. Borrowed authority

A name or an unnamed authority stands in for what was said. When the real source and its statement
are known, name them. Otherwise cut the unsupported claim or the outlet list.

- Watched forms: `experts argue`; `observers have cited`; `industry reports`; `some critics`;
  `several publications`; a list of prestige outlets; a follower count.
- A missing citation alone is not a tell; most writing is unsourced.

### 18. Avoiding is, are, and has

Simple verbs are replaced with longer phrases. Use `is`, `are`, and `has`.

- Watched forms: `serves as`, `stands as`, `functions as`, `operates as`, `marks`, `represents`;
  `boasts`, `features`, `offers`, `maintains`; `refers to`.

## D. Formatting by rule

### 19. Bold as decoration

Words are bolded without a reason, and vertical lists give every item a bold label and a colon.
Remove the bold. Turn a labeled list into prose when the labels carry no information of their own.

### 20. Decorative headings

Headings capitalize every main word; headings or list items carry emojis or arrows as decoration; a
horizontal rule sits between every section; the document opens with a top-level heading that repeats
its own title. A heading written for effect should name what it is.

### 21. Curly quotation marks

Curly quotes appear where the writer or target format uses straight quotes. Most editors auto-curl,
so this is weak alone.

## E. Leftovers from the chat and the draft

### 22. Chatbot residue

A chatbot's greeting, praise, offer, or closing remains in text that should stand on its own. It is
the clearest tell in this list and the easiest to miss when it wraps real content.

- Watched forms: `I hope this helps`, `Of course!`, `Certainly!`, `Great question!`,
  `You're absolutely right`, `Would you like...`, `Want me to...?`, `Should I continue?`,
  `let me know`, `here is a...`

### 23. Knowledge-limit disclaimers and guesses

The text mentions where the model's knowledge ends, or admits it found no source and then fills the
gap with a plausible guess. State what the source does not show, or cut the sentence.

- Watched forms: `as of [date]`; `up to my last training update`;
- `while specific details are limited`; `based on available information`; `not publicly available`;
  `in the provided sources`; `maintains a low profile`; `likely [grew up, studied, began...]`.

### 24. A heading repeated in the first sentence

A heading is followed by a one-line paragraph that restates it before the real content begins.
Remove the repeated sentence.

### 25. Writing about the document instead of its subject

The text describes itself instead of its subject. Mention a previous version only in change logs,
release notes, migration guides, and other documents about change. Keep a source credit the reader
can follow; cut the account of how the work was done. Keep a caveat that changes what the reader
should do.

- Watched forms: `was added to replace`; `generated from`; `compiled from`;
  `anything unconfirmed is flagged rather than guessed`; `the table below compares`;
  `this section is organized by owner`.

## F. Writing for the wrong reader

### 26. Re-explaining what the reader knows

A short reply restates the problem, walks through the diagnosis, and lays out the evidence before it
reaches the decision. Lead with the decision and keep only the reasoning that would change whether
the reader agrees: usually one fact they lack and any link they need to act.

- Watched forms: background the reader wrote or already agreed to; a query, command, or set of
  numbers included to prove a plan will work; the answer itself sitting in the last line.

## When not to act

Each pattern describes a default choice, and a person can use any one on purpose. Leave a watched
phrase alone inside a quotation, a title, a proper name, or a passage that discusses the phrase
rather than uses it. Salutations, sign-offs, and a plain `let me know` in a message predate
chatbots. Text written before November 30, 2022 is not AI-written. People who judge by feel do
little better than chance, and human writing keeps picking up AI habits, so look for several tells
together before concluding.

Keep the details that carry the writer's voice unless they hurt the meaning: a specific, unusual
detail; mixed feelings and unresolved tension; dated, era-bound references; a first-person choice
the writer can explain; a genuine aside, parenthetical, or self-correction.

## Signs of human writing

Wikipedia records what argues against an AI verdict: text that predates public chat models; syntax a
model would not produce; the ability to explain one's own editorial choices; and lexical variety
models do not generate. A single sign never settles authorship.

## Wikipedia field-guide signs worth carrying into general prose review

The rest of the Wikipedia list targets wiki artifacts. The transferable content signs are:

- Undue emphasis on significance, legacy, and broader trends, including claims that a topic has
  shaped discussions about related topics.
- Undue emphasis on notability, attribution, and media coverage, including identification by primary
  or tertiary sources and online presence.
- Superficial analyses that name a cause, effect, or theme without evidence.
- Vague attributions and overgeneralization of opinions.
- Outline-like conclusions about challenges and future prospects, and `Awards and recognition`
  sections.
- A high density of AI-vocabulary words, and avoidance of the basic copulatives `is` and `are`.
- Negative parallelisms, and the rule of three.
- Leads that treat a list or broad article title as a proper noun.
- Collaborative communication, and phrasing written for the user rather than the subject.

Wikipedia's markup, citation, comment, and edit-summary indicators describe wiki maintenance
outcomes and do not transfer to ordinary prose.

## Ineffective and historical indicators

Wikipedia marks some indicators as ineffective or time-bound, which is why they are excluded above:
promotional language in the 2023-2025 window, statements about knowledge cutoffs, section summaries,
prompt refusal, abrupt cut-offs, outdated access-date parameters, lexical diversity, and heavy
em-dash use. Several of these are now also human habits, so acting on them produces false findings.

## Detector rules (Lynote AI text detector)

The Lynote detector supplies the responsible-interpretation half of this reference. Its production
model has two heads: a document head classifying a document as human, AI, or mixed, and a sentence
head classifying each sentence as human, AI, or paraphrased. A separate lightweight local analyzer
returns a 0-100 risk score with verdict, confidence, strongest weighted signals, caveats, and next
steps. The local analyzer and the production model are different components; their capabilities and
evaluation results must not be conflated.

Interpretation rules that hold for both:

- A risk estimate is never proof of authorship.
- Never accuse a named person of cheating, fraud, or misconduct.
- Ask for a longer sample when the text is under about 80 words.
- Prefer `AI-like signals are present` over `This was written by AI`.
- For high-stakes decisions, recommend human review and comparison with known writing samples.
- Short samples and high-stakes decisions require particular caution.
- The mixed class exists because real writing combines original, generated, and paraphrased
  material, so a binary verdict misrepresents it.
- Sentence-level results locate sections that warrant closer attention; they are model
  classifications, not proof of who wrote a sentence.

## Sources

- Humanizer, blader/humanizer, MIT licensed, v4.0.0, the 26 patterns in six families.
- Wikipedia:Signs of AI writing, WikiProject AI Cleanup.
- Lynote AI Text Detector, lynote-ai/ai-text-detector, MIT licensed.
