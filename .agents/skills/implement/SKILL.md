---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it (and its spec, if any) from the local Markdown queue and state its title before starting. If the reference is ambiguous, ask.

For behavior changes, load `tdd` and `ponytail` from this skill's sibling directories. Follow the TDD loop at the agreed public interfaces. Apply Ponytail when writing each failing behavior test and when making the smallest complete change that passes it. Run the test before and after the change and include the results in the handoff.

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Once done, commit your work to the current branch.

Then call the Skill tool with "code-review" to review the work. Commit any fixes on top. Report the branch, how to try the slice, and the checks that ran. Wait for human approval before integration.
