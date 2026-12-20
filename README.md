# Secret Santa, Sorted

An invitation-only Secret Santa that keeps assignments private and repairs a draw when someone drops out. Organizers set the rules, and each participant sees only their own recipient and that person's wishlist.

[Open the live app](https://main.d35eggvsbog7gw.amplifyapp.com) · [Hackathon submission](SUBMISSION.md) · [AWS architecture](ARCHITECTURE.md)

![Live homepage with a hand-coded pixel-art Christmas scene and controls to create or join an exchange](outputs/secret-santa-sorted-home.png)

## See a draw survive a withdrawal

1. **Create a group and share the invitation.** Set a gift budget in the group's currency, choose deadlines, and add a directional rule such as “Avery can't draw Rowan.”
2. **Run the draw and open the private reveal.** The app respects every exclusion. Each giver can then open their recipient's wishlist.
3. **Withdraw one participant.** If Avery drew Noel and Noel drew Ivy, Avery can take over gifting to Ivy if the rules allow it. Everyone else keeps their match. The app sends a private update to the affected giver.

## How it works

- **Constrained draw.** The app uses bipartite matching to assign one recipient per active giver. Self-matches and directional exclusions are removed from the allowed pairs.
- **Minimum-change repair.** When one person leaves, a breadth-first search finds the shortest valid alternating path to repair the draw. If the remaining participants cannot be matched under the rules, the existing draw stays in effect and the organizer gets a private alert. [Matching and repair](ALGORITHM.md)
- **Private, durable updates.** The exchange state and notification drafts commit together in DynamoDB. A worker delivers the private in-app notices and queues opted-in email separately. Assignment emails link to the authenticated reveal page and omit the recipient's identity.

## Running on AWS

The project is deployed in Mumbai (`ap-south-1`), with Amplify Hosting serving the React and TypeScript app. Cognito handles sign-in, and API Gateway and Lambda enforce access to groups, assignments, wishlists, and inboxes. DynamoDB stores the exchange and notification state. EventBridge Scheduler runs deadlines, reminders, and retries. SES sends opted-in mail, and SNS reports delivery events to the worker. [AWS architecture diagram](ARCHITECTURE.md)

**Verified on the deployed app:** Cognito login, invitation join, an automatic draw, private reveal and wishlist access, withdrawal repair, and notification read state. **Local verification:** 25 unit tests and four Chromium journeys covering desktop and mobile, including INR and KWD budgets, concurrent organizer edits, and reduced-motion behavior. [Verification report](TEST_REPORT.md)

**Email status:** SES confirmed delivery of real registration and assignment-ready messages to a consenting test inbox. AWS declined production access, so SES sends only to verified test inboxes in this deployment. The private in-app inbox works independently of email. [Email and deployment details](DEPLOYMENT.md)

## Run it locally

Use Node.js 22 or later.

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://127.0.0.1:5173) and choose a fictional account at sign-in. To try both sides of an exchange, open the invitation from a separate browser profile. The local preview keeps data in memory and clears it when the server restarts.

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The [deployment guide](DEPLOYMENT.md) covers AWS preflight, local release packaging, and notification delivery checks.
