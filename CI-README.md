# Directory checks

The workflow runs install, lint, TypeScript, Vitest and production build from `websites/` on main pushes and pull requests affecting that folder, and by manual dispatch. It has read-only repository permission and no deployment job. Production release still needs owner approval.

The build uses placeholders and Cloudflare's documented always-pass test site key. It never connects to the production database or signs up users. The 30 integration checks requiring separate explicit environments remain skipped by default. A successful default run does not certify hosted database behavior or challenge success on every device.

The configuration was reproduced locally with a fresh install: 424 tests passed, 30 opt-in tests skipped, lint, typecheck and build passed. This is not evidence of a completed GitHub Actions run. Check the repository Actions page for its actual run result. Account restrictions can prevent execution; adding this file does not fix billing restrictions.
