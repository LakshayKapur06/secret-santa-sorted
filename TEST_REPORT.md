# Test report

## Executed

| Command | Result |
| --- | --- |
| `npm install --no-fund --no-audit --fetch-retries=1` | Installed dependencies and generated the lockfile. |
| `npm test` | 22 passing tests for matching, repair, lifecycle, isolation, CORS preflight, notification content, deduplication, and email delivery-state handling with a fake provider. |
| `npm run build` | TypeScript and production Vite build passed. |
| `npm run deploy -- --prepare` | Built Lambda ZIP, frontend assets, and both CloudFormation templates locally. |
| CloudFormation validation with `cfn-lint` | Both generated templates passed after correcting the project tag value. |
| `npm run test:browser` | Two Chromium journeys passed at desktop and mobile sizes. Coverage included invitation clipboard, device-share API invocation, delayed profile loading during invitation entry, wishlist access after reassignment, the private inbox, email preferences, and snowfall with reduced-motion support. |
| 8-bit frontend release | Amplify job 6 passed the live HTTP smoke checks. Chromium verified that the pixel scene and bundled font render at desktop and mobile widths, the landing page requests no illustration files, and reduced motion pauses the snow. |
| `npm audit --omit=dev --fetch-retries=0` | Reported zero published vulnerabilities in production dependencies. |
| `npm run preflight -- --verify` | SES accepted sender verification in Mumbai. The regional identity subsequently reported verified. |
| `npm run preflight -- --request-production` | Submitted the transactional production access request. SES subsequently reported `DENIED` and remained in the sandbox. |
| `npm run deploy -- --publish-only` | Live HTTPS home, SPA deep link, runtime configuration, API health, anonymous notification denial, and Cognito sign-in page passed at the Mumbai deployment. An earlier ZIP entry layout caused HTTP 404s. The final API also passed an explicit cross-origin preflight check after correcting a 401 on OPTIONS requests. |
| `npm run test:cloud` | Passed hosted Cognito login, real DynamoDB group creation, invitation joining, directional exclusions, early draw, private reveal and wishlist, organizer privacy, withdrawal repair, in-app notification read state, and the automatic EventBridge draw. Isolated test accounts were removed afterward. |
| Live DynamoDB reminder readback | Both participants in the scheduled test received exactly one private gifting reminder. |
| `npm run test:cloud` with a consenting inbox | The first two attempts were rejected before acceptance because the worker lacked permission for the delivery configuration set. After correcting IAM and redeploying, SES reported `delivered` for both the real registration and assignment-ready emails. The consenting recipient independently confirmed seeing both messages. |

## Live verification pending

- Cognito self-service signup and password recovery. The cloud browser test used isolated accounts provisioned through Cognito.
- General sending requires a separate SES approval or a configured alternative provider.
- Google OAuth and Resend external integrations.

Local workflow tests use the same application service and an in-memory store. Email provider tests use simulated acceptance and delivery events. Live claims require successful verification against the deployed account.

## Currency and security release

| Check | Result |
| --- | --- |
| `npm test` and `npm run build` | 24 tests passed. The build passed. Coverage included bounded group paging, concurrent creation quotas, and the shared outbound email limit. |
| `npm run test:browser` | Three Chromium tests passed. They verified selecting and saving INR, discovering additional currencies, completing the desktop and mobile exchange flows, and pausing notification polling in a background tab. |
| `npm audit --json` and `npm ls esbuild --all` | One initial low-severity esbuild advisory. After updating esbuild to 0.28.1, npm reported zero known advisories in the tested lockfile. |
| `cfn-lint -r ap-south-1` | Both updated stack templates passed. |
| Public release and Chromium smoke | Amplify job 7 passed. The deployed site applied CSP and HSTS, rendered the pixel UI, denied anonymous group paging and unread-status requests, and opened Cognito through a PKCE challenge. |

## Final release checks

| Check | Result |
| --- | --- |
| `npm test` | 25 tests passed. The follow-up exercised out-of-order SES receipts, exhausted and permanent bounces, rendering failures, and withdrawal cutoffs before a scheduler tick. |
| `npm run build` and `npm run deploy -- --prepare` | TypeScript, Vite and local release packaging passed. |
| `npm run test:browser` | Four Chromium tests passed. Coverage included KWD precision, INR, concurrent organizer edits, a delayed response arriving after a save, the privacy page, snowfall controls and background polling. The targeted mobile rerun passed after aligning the snowfall control. |
| `npm audit --json --fetch-retries=0` | The npm registry reported zero advisories in the resolved dependency tree. |
| `cfn-lint -r ap-south-1` | Both CloudFormation templates passed. |
| AWS project metadata | The live API role can read the fictional user partition and has implicit deny on the mail partition. Readback confirmed deletion protection, DynamoDB throughput, route throttles, Cognito token settings, private release artifacts, and required SES TLS. |
| Mumbai release | Amplify job 9 and both Lambda functions passed verification. The live function hashes match the local release ZIP. Chromium verified the pixel layout at 320 px, the snowfall control, the privacy route, CSP, HSTS, Cognito PKCE, anonymous access denial, and the SES sandbox flag. Both retired illustration URLs returned 404. |
| Static checks | Impeccable reported no source findings. A scoped pattern scan found no recognizable AWS access-key IDs or private-key headers in the application, infrastructure, scripts or tests. |

The SES account readback reported sending enabled, production access disabled, and review `DENIED`. The provider regression tests used simulated receipts. The two earlier sandbox messages remain the evidence of actual mailbox delivery.
