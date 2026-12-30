# Test the public edition

Follow the [quick start](../README.md#start-on-this-computer) to test the browser setup. Run `./yapbuddy doctor` before checking sign-in, provider setup, Talk and device pairing. Mock replies are available for testing without paid requests.

For contributor checks, install the Node and pnpm versions in `package.json`, then run `pnpm install` and `pnpm lint && pnpm typecheck && pnpm test`. CI supplies PostgreSQL for database tests. Run the self-host Playwright tests against a disposable public instance with `PLAYWRIGHT_BASE_URL=http://localhost:8080 pnpm --filter @yapbuddy/web test:e2e`. Use [the recovery guide](SELF_HOSTING.md#operations) to test restoration into a fresh installation.
