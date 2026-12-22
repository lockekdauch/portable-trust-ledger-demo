# Project Rules

- Keep zero npm dependencies. Preserve `server.mjs`, `lib/`, `public/`, and all tests.

## Git workflow

After every meaningful feature or fix:

1. Run `npm test` and confirm all tests pass.
2. Check `git status` and `git diff --stat` to confirm no `.env`, tokens, keys, or temp files are staged.
3. Stage changes, commit with a concise conventional commit message (e.g., `feat: ...`, `fix: ...`), and push to `origin main`.
4. Never use `git push --force` or commit secrets (`PINATA_JWT`, `.env`, `ghp_*`).
5. If `npm test` fails, fix the issue first — do not commit or push broken code.
