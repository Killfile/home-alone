# Feedback: TDD workflow

The user wants test-driven development where possible: write a failing test for
each behavior first, then implement until it passes. This applies to the pure
domain layer (src/domain/model.js) and the API layer.

Also persistent: the model crashes under high memory, so break work into
discrete, verifiable steps and verify each module (smoke test / `npm test`)
before moving to the next. Keep the mapping-seam architecture (the model layer
never touches raw YAML), pure functions, and deterministic ordering. Keep the
frontend API contract intact (additive changes are OK).
