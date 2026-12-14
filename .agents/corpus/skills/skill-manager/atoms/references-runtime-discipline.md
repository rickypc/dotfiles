---
atoms:
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-e3eb1ec5ce
    placements:
      - headingPath:
          - Model error recovery and tool-call discipline
          - Model error recovery
    precedence: 0
    probeIds:
      - train-03
    status: active
    tags: []
    textSha256: e3eb1ec5ce7271715e79dc5164762956c4038a2e51e38bb58f2e0c9b775d17c8
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-54376d25cd
    placements:
      - headingPath: &ref_0
          - Model error recovery and tool-call discipline
          - Tool-call and sandbox discipline
    precedence: 0
    probeIds:
      - train-01
    status: active
    tags: []
    textSha256: 54376d25cd772507a58daa71388f2a4ac3cda4aa5328e846d6fc1150f5f32ac1
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-5101a105e0
    placements:
      - headingPath: *ref_0
    precedence: 0
    probeIds:
      - train-02
    status: active
    tags: []
    textSha256: 5101a105e024d390fc90ffbc7c780af90f792177306175fcfb947f7da7dc70c6
description: >-
  Rule atoms placed in skills/skill-manager/references/runtime-discipline.md;
  derived from comprehension probe evidence.
schemaVersion: 1
sensitivity:
  - mutantsFlipped: 1
    mutantsTried: 2
    probeId: train-01
  - mutantsFlipped: 0
    mutantsTried: 2
    probeId: train-02
  - mutantsFlipped: 0
    mutantsTried: 1
    probeId: train-03
source: skills/skill-manager/references/runtime-discipline.md
tags:
  - atoms
title: Atom map for skills/skill-manager/references/runtime-discipline.md
type: atom-map
---

Atoms for `skills/skill-manager/references/runtime-discipline.md`.

| Atom           | Placements                                                                       | Probes |
| -------------- | -------------------------------------------------------------------------------- | ------ |
| `r-e3eb1ec5ce` | Model error recovery and tool-call discipline > Model error recovery             | 1      |
| `r-54376d25cd` | Model error recovery and tool-call discipline > Tool-call and sandbox discipline | 1      |
| `r-5101a105e0` | Model error recovery and tool-call discipline > Tool-call and sandbox discipline | 1      |
