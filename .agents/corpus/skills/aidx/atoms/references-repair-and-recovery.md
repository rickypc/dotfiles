---
atoms:
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-e4e2431639
    placements:
      - headingPath: &ref_0
          - "Repair loops, recovery checkpoints, and final-gate packets"
    precedence: 0
    probeIds:
      - train-01
    status: active
    tags: []
    textSha256: e4e2431639eb164b4a89fb647aacad4ca22370837b8723acf64b071adab5125c
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-b87335ab8b
    placements:
      - headingPath: *ref_0
    precedence: 0
    probeIds:
      - train-02
    status: active
    tags: []
    textSha256: b87335ab8b96d6472a330e6323fcad18ac7d3a982a38697eb7fb4d3694bdd881
  - behavioral: false
    harmful: 0
    helpful: 0
    id: r-ddc7478299
    placements:
      - headingPath:
          - "Repair loops, recovery checkpoints, and final-gate packets"
    precedence: 0
    probeIds:
      - train-03
    status: active
    tags: []
    textSha256: ddc74782992691f4bee6effaf6ef83135ecf554800a6ff032fe7e4aed04d0f1d
description: >-
  Rule atoms placed in skills/aidx/references/repair-and-recovery.md; derived
  from comprehension probe evidence.
schemaVersion: 1
sensitivity:
  - mutantsFlipped: 1
    mutantsTried: 1
    probeId: train-01
  - mutantsFlipped: 1
    mutantsTried: 2
    probeId: train-02
  - mutantsFlipped: 2
    mutantsTried: 2
    probeId: train-03
source: skills/aidx/references/repair-and-recovery.md
tags:
  - atoms
title: Atom map for skills/aidx/references/repair-and-recovery.md
type: atom-map
---

Atoms for `skills/aidx/references/repair-and-recovery.md`.

| Atom           | Placements                                                 | Probes |
| -------------- | ---------------------------------------------------------- | ------ |
| `r-e4e2431639` | Repair loops, recovery checkpoints, and final-gate packets | 1      |
| `r-b87335ab8b` | Repair loops, recovery checkpoints, and final-gate packets | 1      |
| `r-ddc7478299` | Repair loops, recovery checkpoints, and final-gate packets | 1      |
