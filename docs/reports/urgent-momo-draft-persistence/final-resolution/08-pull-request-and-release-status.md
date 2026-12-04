# 08 - Pull request and release status

## Branch and pull request

| Item | Value |
|---|---|
| Repository | `Delkay-byte/BloomCore-One` |
| Base | `main` at `2a1530733f17b847854878e77e112bab12b1ea8b` (unchanged; no reconciliation needed) |
| Branch | `fix/maacash-momo-draft-and-reconciliation` |
| Pull request | **#84** - "fix(maacash): persist incomplete MoMo drafts and correct opening-balance validation" |
| State | open, **not merged** |
| Migration | none (no schema change) |

Commits on the branch:

1. `e22db24` - save incomplete drafts; enforce the opening balance on submit; refusal events; form clarification; 18 server-side scenarios; 5 rule tests; browser regression; CI job.
2. `fcfb7bf` - mirror the opening-balance comparison on the live form (materiality from the figures being typed, not only from the last server read).
3. `d627871` - update the two suites that encoded the old behaviour.

## What the branch does not do

- It does not merge, deploy, migrate or publish anything. Production remains on `2a15307` (`dep-dc906gs9v7es73bb6dfg`).
- It does not touch the genuine business, its drafts, workers or balances.
- It does not modify either staging service.
- It does not include unrelated FD-6 CSP/COEP/ZAP work.

## To release (owner decision, not performed here)

1. Review PR #84 and its CI checks; merge to `main` when satisfied.
2. Let Render deploy `maacash` from the merge commit, or trigger it, then read the deployment's commit SHA from Render - not from the homepage or `/api/health` alone.
3. Confirm `/api/health` and the Render deployment record agree on the new SHA before asking anyone to use the form.
4. Run the agent verification in `05-automated-test-results.md` § "Production verification script" with one authorised agent on their own figures: enter figures, save an incomplete day, leave, return, confirm the values are present, enter the opening explanation, submit normally. Nobody else enters or submits their figures.
5. Only then report the fix as live.

## Blocker history

The earlier session could not push because no GitHub credential was present in that session. `gh` on this machine is authenticated as `Delkay-byte` with `repo` and `workflow` scopes, which is what allowed the branch, the PR and the CI runs. No token was requested in chat and none is stored in the repository.
