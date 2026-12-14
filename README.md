# HomeRepo

Personal feature-delivery skills for Codex and Claude Code.

## Use the skills

Open the same checkout in a fresh Codex or Claude Code session. The shared skills are `grill-me`, `to-spec`, `to-tickets`, `tdd`, `ponytail`, `implement`, and `code-review`. The two project subagents are `slice-implementer` and `slice-reviewer`.

1. Use `grill-me` to settle the feature's scope and `to-spec` to save those decisions and agree on the public interfaces to test.
2. Use `to-tickets` to break the spec into reviewable slices and record the agreed behavior checks on the tickets.
3. Use `implement` for an approved ticket. Each TDD cycle uses Ponytail to write one focused behavior test and confirm it fails, then make the smallest complete change and confirm the same test passes. The slice goes through code review before approval.

For another project, make its working directory and rules available in the agent session. Save the feature spec and queue in that project. For a handoff, give the next agent the spec, queue, and ticket ID. For review, also include the diff and verification results.

## Run AFK tickets with Codex

Sign the local Codex CLI in with ChatGPT. In the target Git repository, use `to-spec` and `to-tickets` to create a `spec.md` and `tickets.md` for each feature. Keep the two files together and make the queue visible to Git. Review the queue before changing a ticket to `Ready`.

From the target repository, run the script with the executable and arguments for your project's check. For example, for a project that uses Node's test runner:

```powershell
git switch -c feature/example
node D:/Development/HomeRepo/scripts/run-ticket.mjs --watch --check node --test
```

Each ticket starts from the current committed Git revision in its own branch and worktree. The runner includes HomeRepo's Ponytail instructions in the implementation prompt, so the same test-first loop works in target repositories. The runner records the target feature branch, slice branch, and reviewed commit in the queue. With `--watch`, the runner dispatches up to two eligible AFK tickets at a time and waits while open tickets need review or human input. Ctrl+C stops new dispatches and lets active jobs settle. Omit `--watch` to process at most one approval or eligible AFK ticket, giving approvals priority.

The runner prints the report path after implementation, independent review, and checks. A successful slice waits at `Ready for review`. Read the report and try the slice in its worktree, then change its status to `Approved` in the feature checkout's `tickets.md`. The runner merges the reviewed commit with the current feature tip in a separate worktree and runs the same project check on the combined result. A passing check lets it advance the feature branch and mark the slice `Done`. Dependents become eligible on the next scheduling pass. You decide when to merge the feature into `main`.

If implementation, review, integration, or checks fail, the ticket moves to `Needs attention`. The runner preserves the slice and prints a report. A failed integration also preserves its worktree when one was created. To retry integration of the same reviewed commit after addressing the reported failure, set the status to `Approved` again. For a slice reviewed before the runner recorded commit and branch details, set it back to `Ready` to run a fresh review from the feature checkout.

Run `node --test scripts/run-ticket.test.mjs` for the runner tests.

## Maintain the shared files

Edit the skill sources in `.agents/skills/` and the role instructions in [agents/roles.json](agents/roles.json). Run `./scripts/sync-agents.ps1` to update the tool-specific copies and `./scripts/sync-agents.ps1 -Check` to verify them.

Five skill sources come from [Matt Pocock's skill collection](https://github.com/mattpocock/skills/tree/26fa27ad68141638ee4bc87a99b37dbca79a13da). The planning and implementation skills use HomeRepo's local Markdown workflow.

HomeRepo's `ponytail` skill adapts the core [Ponytail v5.4.0](https://github.com/DietrichGebert/ponytail/tree/v5.4.0) instructions for the TDD loop.
