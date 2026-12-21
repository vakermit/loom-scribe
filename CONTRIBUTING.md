# Contributing

Fixes, benchmark results for more models, new model server modules and clearer documentation are all welcome.

## Before you start

For anything larger than a fix, open an issue first and say what you want to change. It saves you writing something that does not fit.

[docs/development.md](docs/development.md) covers the code layout, the tests, and how to measure a change to the reader.

## Checklist for a change

- `bun test` passes.
- `bun run typecheck` passes.
- `bun run build` passes.
- The same four checks run in CI on Linux, Windows and macOS (`.github/workflows/ci.yml`).
- Behaviour changes come with a test that would have failed before.
- A change to what the reader is asked comes with benchmark numbers from before and after, on at least one model.
- The pre-commit hook is on (`git config core.hooksPath .githooks`) and passes. It blocks home-directory paths, email addresses, keys and local data files.
- No story text, exported world or database is included. Examples use invented names.
- Corpus and sample text stays free of adult content and real people.

## Reporting a fault

Say which model and model server you used, the world's context length, and what you expected. If a reply was read wrongly, the **Debug** tab for that turn has what was sent and the reader's raw answer; paste the relevant part. Remove anything from your story you would not want public.

For anything that could expose other people's stories, do not open a public issue: see [SECURITY.md](SECURITY.md).

## Licence of contributions

Loom Scribe is released under the [PolyForm Noncommercial License 1.0.0](LICENSE.md), and the author also grants commercial licences on request.

By submitting a contribution you confirm that you wrote it, or otherwise have the right to submit it, and you agree that:

1. it is licensed to everyone under the project's licence, and
2. the project's author may also license it under other terms, including commercial ones, as part of Loom Scribe.

You keep the copyright in your contribution. If you cannot agree to this, please open an issue describing the change instead of sending code.
