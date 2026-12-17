# Model error recovery and tool-call discipline

### Model error recovery

When the model API returns "Not Found" with `isRetryable: false` and `nvcf-status: errored`, display
the following fenced recovery prompt to the user instead of the raw error message:

```
Continue from where you left off.
```

The session state is persisted, so no work is lost. If the model is consistently down, suggest
switching to a different provider/model.

### Tool-call and sandbox discipline

- Every tool call must carry a non-empty `description` per its schema; omission is a contract
  violation. On a schema rejection, re-read the tool schema once, then retry with the corrected
  shape - never resubmit the same malformed call.
- When the command tool drops the output of a slow command, follow
  [long-running-commands.md](long-running-commands.md).
