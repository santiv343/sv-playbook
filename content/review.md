# Reviewer Checklist

Run on EVERY pull request, in full, by the human or reviewer agent. Items
here cannot be validated mechanically — that is why they exist. Anything
that becomes mechanizable graduates to a lint/gate and leaves this list.

## Merge gate — partly mechanized, partly process-enforced
*Canonical statement: `AGENTS.md` hard rule #2.*

No change reaches `main` without a PR **and** a reviewer's APPROVED verdict.
**Mechanized:** GitHub branch protection on `main` — `enforce_admins` on, direct
pushes rejected, `verify` (ubuntu/windows) status checks required, linear history.
**Process-enforced:** the *independent approving review* is not mechanically
required — a single-token repo cannot force it via API (the author cannot
self-approve). A SEPARATE reviewer agent gives the verdict and **performs the
merge** on APPROVED (M1–M3 in `docs roles/reviewer`). `PLANNED`: mechanize the
approval with a second identity / bot token or CODEOWNERS. The mechanized floor
is the no-direct-push + status-check block; an agent that merges or pushes to
`main` without an APPROVED review violates the constitution.

## Hard rules — any hit is an INSTANT REQUEST CHANGES, no weighing
- [ ] Single source (PRINCIPLE-011), concept-wide: no fact defined twice — no duplicated type unions, scattered domain literals, parallel lists, half-applied constants, copy-pasted config, restated rules. If two places must change together, it is one hit.
- [ ] Any suppression, gate weakening, or baseline added.
- [ ] Any adapter, agent, worker, or transport that bypasses application capabilities, duplicates a transition/rule, or writes owned state directly (PRINCIPLE-012).
- [ ] Any architecture/refactor pass that retains an existing mechanism without an explicit target responsibility, `preserve|transform|derive|remove` classification, and evidence — or that updates the conclusion without its canonical spec and audit mirror in the same pass (PRINCIPLE-017).
- [ ] Any claim without literal command output.

## Code judgment
- [ ] Names say what things are; an outsider understands each public name at sight.
- [ ] Dispatch/branching uses lookup tables once past ~3 branches.
- [ ] No reinvented wheels: prefer stdlib/established solutions within the dependency policy.
- [ ] Abstractions are earned: no speculative interfaces, wrappers, or "just in case" layers.
- [ ] Errors expected by contract return codes/results; broken invariants throw.

## Test quality (anti TDD-theater)
- [ ] Each RED test fails for the named functional cause, not incidentally.
- [ ] Tests would catch a plausible regression (not vacuous, not tautological).
- [ ] Edge and failure paths outweigh happy paths in new coverage.

## Scope and evidence
- [ ] Diff stays inside the declared write-set; every DEVIATION is recorded with rationale.
- [ ] Evidence quotes literal command output; SHAs come from git, not memory.
- [ ] Docs the change makes stale are updated in the same PR.

## Root-cause bar (PRINCIPLE-014)
- [ ] Did this change close the class of failure, or only the instance?

## Taste pass
- [ ] Read the user's global + project taste files; flag anything that violates
      an entry, and propose new taste entries for corrections the review makes.
