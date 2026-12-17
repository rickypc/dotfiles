# Long-running commands when the command tool drops output

Use this only when the agent harness fails to return the output of a slow command, for example a GPU
job or an evaluation run. Symptom: a slow call returns nothing, or returns before the command ends.
The problem was seen on one harness. Other harnesses may not have it, and this guide may not apply.
A harness that returns output reliably does not need it.

## The pattern

Hand the wait to a background worker, such as a workflow or a sub-agent, that reports back when it
finishes. The harness wakes the caller on that report, so the caller never polls.

1. Start one worker. Give it a brief that stands alone:
   - the exact command and its working directory
   - a log file in the temp folder, named for this run, for example `<temp>/<label>.log`
   - the order to run the command in the background with its output in that log, to end the log with
     a line `finished exit <code>`, and to read the log tail in short calls until that line shows
   - the order to report the exit code and the last 20 lines of the log, and nothing else
2. Do other work or end the turn. Do not poll.
3. When the report arrives, read the exit code and the log tail. The code decides success.
4. If the worker fails, or the harness has no worker, do not retry in a loop. Ask the owner to run
   the command and give the exact command, the log path and what to look for.

## Scenarios

| What you see                                 | What it means and what to do                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| The worker reports `finished exit 0`         | Done. Use the log tail and go on.                                                  |
| The worker reports `finished exit <nonzero>` | The command failed. Report the log tail. Do not rerun it unchanged.                |
| The worker reports it could not finish       | Ask the owner to run the command, as in step 4.                                    |
| The harness cannot start a worker            | Ask the owner to run the command, as in step 4.                                    |
| No report arrives and the worker is idle     | Read the log tail once. If it has no `finished` line, ask the owner, as in step 4. |

## Rules

- Start the job once. A repeated start runs the command twice and fights over memory and the GPU.
- Never ask the owner to say the job is done. Ask the owner only when step 4 applies or at a real
  checkpoint, such as a review step or a decision that belongs to the owner.
- Keep the log and any throwaway script in the temp folder, never in `/tmp`.
- Never run two measurements or GPU jobs at once; they compete for memory and slow each other down.
- Read only the tail. Never print a whole long log into the conversation.
- Record the log path in the task log so a resumed session can find the same job.
