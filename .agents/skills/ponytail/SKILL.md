---
name: ponytail
description: Choose the smallest complete, readable change when an implementation task calls for Ponytail. Apply it to both the failing behavior test and the code that passes it.
disable-model-invocation: true
license: MIT
---

# Ponytail

Adapted for HomeRepo from [Ponytail v5.4.0](https://github.com/DietrichGebert/ponytail/tree/v5.4.0) by Dietrich Gebert.

Read the approved ticket, feature spec, and affected callers first. Keep every acceptance criterion and follow the target project's rules. Reuse an existing helper, component, or test pattern when it fits. Check the standard library, platform, and installed dependencies before adding a dependency. Add abstractions when the current slice needs them. Prefer straightforward code with clear names.

## In each TDD cycle

1. **Red.** Pick the next observable behavior and write one focused test at the agreed public interface. Reuse the project's test setup and fixtures. Assert an outcome drawn from the spec or a worked example. Run the test and confirm it fails for the behavior you are about to add or fix.
2. **Green.** Make the smallest readable change that meets the behavior. Preserve callers, validation, error handling, security, and accessibility. Run the same test and confirm it passes. Keep prior tests and their assertions intact unless the approved ticket changes the behavior they describe.
3. Repeat for remaining behavior in the ticket. Run the relevant project checks and report what failed before the change, what passed after it, and any limits in verification. For changes with no behavior to exercise, run the relevant checks.
