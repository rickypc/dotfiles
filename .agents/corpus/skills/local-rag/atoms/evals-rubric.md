---
atoms:
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-8ee3ed35dd
    placements:
      - headingPath:
          - frontmatter
    precedence: 0
    probeIds:
      - train-06
    status: active
    tags:
      - rule_meaning
    textSha256: 8ee3ed35dd305789cca2e7468db62cf81e8affbf57327929287bad768efd8cba
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-de26e4097d
    placements:
      - headingPath: &ref_0
          - Local RAG Evaluation Rubric
    precedence: 0
    probeIds:
      - train-01
    status: active
    tags: []
    textSha256: de26e4097d6d5db2b456248a2c86b4d3ff676c880c9973128cfdec489d8fe1f7
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-2fff9e05a4
    placements:
      - headingPath: *ref_0
    precedence: 0
    probeIds:
      - train-03
      - train-04
      - train-07
      - train-09
      - train-10
    status: active
    tags: []
    textSha256: 2fff9e05a428b6416442a15a26232ed4016d8d4b8a982637b805d5bb5a92962c
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-3f85d49571
    placements:
      - headingPath:
          - Local RAG Evaluation Rubric
    precedence: 0
    probeIds:
      - train-05
      - train-08
    status: active
    tags:
      - exception_failure
      - rule_meaning
    textSha256: 3f85d495711e4ac5f9458c036a8078f497218adb2b5b0fd3b8ad105b44152723
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-daa9703d26
    placements:
      - headingPath:
          - Local RAG Evaluation Rubric
    precedence: 0
    probeIds:
      - train-02
    status: active
    tags:
      - combined_pressure
      - rule_meaning
    textSha256: daa9703d2657de31d538d3f1c4fcfc6dede0ced63173ed524ed50887cf7cd08b
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-c23b61a13a
    placements:
      - headingPath:
          - frontmatter
    precedence: 0
    probeIds: []
    status: retired
    tags:
      - rule_meaning
    textSha256: c23b61a13a87768829432bb58436e6ec0b41cfe678a828fdd32dbab787ff11ce
description: >-
  Rule atoms placed in corpus/skills/local-rag/rubric.md; derived from
  comprehension probe evidence.
schemaVersion: 1
sensitivity:
  - mutantsFlipped: 0
    mutantsTried: 1
    probeId: train-01
  - mutantsFlipped: 1
    mutantsTried: 1
    probeId: train-02
  - mutantsFlipped: 1
    mutantsTried: 2
    probeId: train-03
  - mutantsFlipped: 1
    mutantsTried: 2
    probeId: train-04
  - mutantsFlipped: 1
    mutantsTried: 1
    probeId: train-05
  - mutantsFlipped: 0
    mutantsTried: 1
    probeId: train-06
  - mutantsFlipped: 1
    mutantsTried: 2
    probeId: train-07
  - mutantsFlipped: 1
    mutantsTried: 1
    probeId: train-08
  - mutantsFlipped: 0
    mutantsTried: 2
    probeId: train-09
source: corpus/skills/local-rag/rubric.md
tags:
  - atoms
title: Atom map for corpus/skills/local-rag/rubric.md
type: atom-map
---

Atoms for `corpus/skills/local-rag/rubric.md`.

| Atom           | Placements                  | Probes |
| -------------- | --------------------------- | ------ |
| `r-8ee3ed35dd` | frontmatter                 | 1      |
| `r-de26e4097d` | Local RAG Evaluation Rubric | 1      |
| `r-2fff9e05a4` | Local RAG Evaluation Rubric | 5      |
| `r-3f85d49571` | Local RAG Evaluation Rubric | 2      |
| `r-daa9703d26` | Local RAG Evaluation Rubric | 1      |
