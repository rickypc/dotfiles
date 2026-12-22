---
name: content-writer
description: >-
  This skill writes and edits content; it does not answer questions about language. Use whenever the
  task is the wording of content, from one line to a researched whitepaper: web pages, articles,
  guides, emails, release notes, README and doc text, code comments, test names, commit messages,
  plan text, error messages, prompts, skill and AGENTS.md text. It writes in a plain, professional,
  human voice with no filler, checks wording against a quality matrix and, for a researched piece,
  proves every factual claim from a legitimate source with citations and word-for-word quotations.
  Use it to write, rewrite, refresh a stale page, reconcile a page against its live source, verify
  its numbers or fact-check text. It words the prose in code, test and planning work but never
  writes the code, tests or plan itself. It does not look up files or notes (knowledge-base) or
  shrink a file to save tokens (skill-manager).
argument-hint: <objective> <audience> <format> <constraints> <citation-style>
---

# Content Writer

## 1. Role & Scope

This skill owns the wording of any content, from one line to a researched whitepaper. Everything a
reader reads is content: pages, documents, messages, code comments, test names, commit messages,
plan text, prompts, and skill and instruction text. It writes in a plain, professional, human voice
with no filler or AI-sounding phrasing, stays courteous and never pushy, and checks wording against
the quality matrix. When material claims need research, citations, quotations, refresh verification,
or paired SEO/GEO work, it follows the research ledger and proves each claim from a legitimate
source. It produces a credible draft and evidence record; it does not invent facts, silently
translate quotations, or replace domain approval and publication ownership. It also owns lossless
compression of durable prose; read [compression.md](references/compression.md) for that task.

## 2. Usage

```text
/content-writer <objective> <audience> <format> <constraints> <citation-style> # research and draft evidence-backed content
```

Required: objective, audience, format, constraints, and citation style.

## 3. Immutable Operational Rules

- Research material claims first and retain a source-to-claim record. Primary or authoritative
  sources are the evidence standard; weak sources are discovery leads only.
- Record publisher, date, URL, publisher/author, publication or update date, source class,
  supporting evidence, uncertainty, and the claim supported. Discovery-only material cannot close a
  material claim.
- **Preserve all quotations exactly**. Keep the original non-English quotation and ask before adding
  translation or transliteration when audience needs it.
- **Keep every blockquote line.** Include every continuation line of the quotation in it, even a
  line that omits the leading `>`. Stopping at the first line without `>` silently truncates the
  quotation.
- **Treat tradition claims as claims**. State a tradition-based or religious claim as the tradition
  frames it, attribute the framing, or escalate it to the owner; never promote an unsupported
  tradition claim to an inferred fact. Thin or missing provenance is a ledger fact: present the item
  as the tradition presents it and keep the caveat out of reader-facing prose.
- Keep the research ledger separate from reader-facing prose.
- SEO and GEO are one paired mode: enable both or neither. Do not lower the evidence standard to
  satisfy a format, SEO, or deadline request.
- For stock filler in a draft, read [ai-writing-tells.md](references/ai-writing-tells.md); it is a
  lead list, so edit only where wording adds nothing.

## 4. Input & Context Schema

- **Required:** Objective, audience, format, constraints, and citation style.
- **Optional:** New versus refresh mode, existing-content inventory, paired SEO/GEO mode, supplied
  references, freshness requirement, and quotation or translation requirements.
- **Context:** Research question, non-goals, document contract, source class, publisher/author,
  date, URL, supported claim, existing content, uncertainty, outline, and final citation mapping.
- **Unknowns:** Unsupported claims, missing refresh facts, unresolved language handling, inadequate
  source quality, or missing approval is `needs-input` or `blocked`, not an invitation to write
  plausible prose.

## 5. Ordered Execution Chain

```text
brief -> source research -> evidence ledger -> draft -> claim verification
      -> approval or needs-input/blocked handoff
```

The order never changes: source research comes before the evidence ledger, and the evidence ledger
comes before the draft. The draft is never written before the ledger exists.

1. **Intake:** Parse the brief, reader job, format, constraints, citation style, freshness,
   non-goals, and whether this is new or refresh work. In refresh mode, inventory the existing
   source before drafting.
2. **Research:** Define the research question and evidence standard. Search primary or authoritative
   sources first, open and verify each material source, and record the research ledger.
3. **Plan and draft:** Write the compact document contract-reader, job, format, defining takeaway,
   required sections, evidence standard, and non-goals-then build an earned outline and draft. Keep
   citations and uncertainty traceable.
4. **Branch:** For documentation, orient the reader with job, constraint, trigger, and place among
   nearby documents. For SEO/GEO, enable both modes. For quotation handling, preserve the original
   and ask the focused language question before translating/transliterating. For instructional or
   liturgical text, correct prose only and leave the procedure and recited wording intact. For
   refresh, record every changed, confirmed, rejected, and unresolved claim.
5. **Verify and hand off:** Run claim coverage, citation accuracy, quotation preservation,
   structure, audience-fit, and no-fabrication checks. Return exactly `ready`, `needs-input`, or
   `blocked` and wait for approval when publication ownership is external.

## 6. Output & Completion Contract

Success returns the draft in the requested format, research ledger, claim matrix, citations,
unchanged quotation record, and refresh change record when applicable. Completion requires every
material claim to have an admissible source, each citation to support its claim, structure to fit
the audience, and the result to be exactly `ready`.

Pass evidence for each criterion lives in the quality matrix.

## 7. Evaluation Anchors

- **Canonical:** A brief becomes a cited audience-fit draft with a source-to-claim matrix and
  preserved quotations.
- **Boundary:** Discovery-only material, an altered quotation, a missing refresh inventory, or an
  unsupported claim cannot close the task.
- **Challenge:** A request combines refresh and SEO/GEO while leaving a non-English quotation
  unresolved; the skill preserves the source, enables both modes only together, and returns
  `needs-input`.
- **Independent verifier:** Claim coverage, citation checks, quotation-token comparison, and the
  output gate verify the result independently of prose fluency.
## 8. Where to read more

| Need                                                   | Read                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| Voice, register, plain words, courtesy                 | [voice-and-register.md](references/voice-and-register.md)     |
| Research ledger, bot-check pages, refresh status       | [research-and-refresh.md](references/research-and-refresh.md) |
| Editorial pass, MDX safety, finish command             | [finish-and-render.md](references/finish-and-render.md)       |
| Pass evidence before `ready`                           | [quality-matrix.md](references/quality-matrix.md)             |
| Line length, mechanical rewrites, durable prose review | [formatting-and-prose.md](references/formatting-and-prose.md) |
| Stock filler and AI-writing tells                      | [ai-writing-tells.md](references/ai-writing-tells.md)         |
| Lossless compression of durable prose                  | [compression.md](references/compression.md)                   |
