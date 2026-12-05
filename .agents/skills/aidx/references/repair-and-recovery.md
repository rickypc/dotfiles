# Repair loops, recovery checkpoints, and final-gate packets

Use a failure-first repair loop for multi-lane work: run one baseline discovery or validation pass,
collect independent failures, apply compatible repairs as one batch, run focused checks, and run the
final gate once. Keep a concise command/result/next-action ledger. Never rerun an unchanged full
gate after each individual fix.

Put recovery in the work contract. For work spanning phases or sessions, leave a checkpoint at each
phase boundary: the completed work, the validation receipts that prove it, and the next action. When
a turn aborts, a call fails, or a session resumes, diagnose the failure once, then resume from the
latest checkpoint instead of re-deriving or silently repeating completed work. Each modification is
followed by its focused check, and a failed check reacts at that boundary - diagnose once, repair,
or stop - before the next modification. A recovered interruption never skips closeout: finished work
must still be recorded as finished.

Final-gate action packets are executable repair instructions. When a checker returns a non-blocked
packet with explicit `allowedPaths`, required actions, and forbidden actions, the owning workflow
must immediately apply that packet through the owner's explicit apply route, verify the allowed
target, and rerun the same gate. Never merely display, summarize, or hand off a safe packet. A
missing, blocked, ambiguous, or unsafe packet is a hard stop; do not invent a repair or cross its
boundaries.
