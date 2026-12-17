# Research ledger, claim matrix and refresh

Read this when a claim needs a source or a page needs a refresh.

For substantial research, keep one Markdown ledger with: question/claim, source class,
publisher/author, publication/update date, URL, supporting evidence, uncertainty, and final
citation. Map every material claim to an admissible source before returning the draft. If a claim
cannot meet the standard, retain the gap and stop. **Fetch a bot-check page with a real browser.**
When `web_fetch` or `curl` on a source returns a Cloudflare "Just a moment…" interstitial, that is a
bot check: the page is neither empty nor evidence. Keep the citation that already supports the
claim, then borrow the project's own browser (for example the repository's `@playwright/test` with
the installed system Chrome, launched headful; headless builds usually stay on the interstitial) and
poll until the challenge wording clears. Record the fetch mode and the saved extract path in the
ledger, and leave any source that only ever returned the interstitial `unverified`.

### Refresh and research distillation

Treat the current source as the starting authority. Check each draft-only claim against live
evidence, then assign one status:

- `current`: the current source supports the claim.
- `confirmed-and-missing`: live evidence confirms the claim, but the current source omits it.
- `conflicted/obsolete`: evidence conflicts with the claim or shows it is obsolete.
- `unverified`: live evidence cannot verify the claim.

The verified current fact wins. Reject obsolete and unverified claims; do not preserve them as a
chronological log.
