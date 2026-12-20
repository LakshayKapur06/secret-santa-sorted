# Deployment and notifications

## Status

The public site is running on [Amplify Hosting](https://main.d35eggvsbog7gw.amplifyapp.com). Both production stacks are in the Mumbai region. SES and SNS confirmed delivery of real group-registration and assignment-ready messages, and the consenting recipient confirmed seeing both messages. AWS declined production access, so transactional email remains restricted to regional sandbox recipients. Resend is available as a provider adapter, and Brevo was investigated as a fallback.

| Stack | Deployed resources |
| --- | --- |
| `secret-santa-sorted-hosting` | Amplify production branch and private release artifact bucket |
| `secret-santa-sorted-backend` | Cognito, API Gateway HTTP API, application and worker Lambdas, DynamoDB table and stream, shared EventBridge schedule, CloudWatch log groups, SES configuration set, and SNS delivery topic |

The project uses **ap-south-1** and initially deploys with **email off**. The scripts use the selected AWS profile’s region unless you override it with `AWS_REGION`. Use the same region for SES identity verification and deployment. See the [architecture](ARCHITECTURE.md) for resource and data flows.

## AWS access

On Windows, install the official [AWS CLI v2 for Windows](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html). Open a fresh PowerShell terminal and run:

```powershell
aws login --profile secret-santa
aws sts get-caller-identity --profile secret-santa
$env:AWS_PROFILE = 'secret-santa'
$env:AWS_REGION = 'ap-south-1'
npm run preflight
```

Use a deployment identity with permissions to manage the project’s CloudFormation stacks and their resources. An IAM identity that signs in with `aws login` may need the `SignInLocalDevelopmentAccess` managed policy in addition to deployment permissions. If the account uses IAM Identity Center, run `aws configure sso --profile secret-santa` and use `aws sso login --profile secret-santa` when the profile needs a new session. [AWS local sign-in](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html) · [IAM Identity Center CLI setup](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html)

## Provision and verify

1. Run `npm ci` and `npm run preflight`. Preflight reports the selected AWS account and regional SES sending status without exposing credentials or SES identity addresses.
2. Run `npm run deploy`. With `SANTA_EMAIL_MODE=off` the AWS deployment has the private inbox, invites, authentication, and scheduler without waiting for an email provider.
3. The script creates a hosting stack with an Amplify app, manual production branch, and private artifact bucket. It then creates the backend stack with Cognito, HTTP API, Lambda, DynamoDB, Scheduler, CloudWatch and, in SES mode, an SES configuration set and SNS delivery topic. The build uses the exact Cognito callback and API origin returned by the stacks.
4. The script publishes the assets to Amplify and waits for the job. It checks the public home, SPA deep link, runtime configuration, health endpoint, protected route, and managed sign-in page. The deployed URL and stack outputs are saved locally in `.local/aws-deployment.json`. [Amplify manual deployment](https://docs.aws.amazon.com/amplify/hosting/userguide/manual-deploys.html)

When SES is configured, publication reads the regional SES account status and writes only a sandbox flag to the public runtime configuration. The email preferences page explains the verified test inbox restriction when the flag is present. A failed SES status lookup leaves the flag unset and allows publication to proceed.
5. Use a consenting test inbox to verify Cognito signup and password recovery. With isolated test accounts, create and join an exchange, run a draw, open a private reveal, and confirm that a withdrawal updates the assignment and inbox. The public HTTP smoke does not create accounts. [Executed test coverage](TEST_REPORT.md)

Re-run `npm run deploy` with the same region, stack name, and intentional settings for a release. A stack in `ROLLBACK_COMPLETE` needs operator review before deleting or recreating it. Inspect the failed logical resource in CloudFormation Events. A new browser build uses `/app-config.json` for public identifiers only.

For a frontend-only change, run `npm run deploy -- --publish-only`. This uses the configuration from the current AWS stacks. The release ZIP keeps `index.html` and `app-config.json` at the archive root. For a backend-only update, use `npm run deploy -- --backend-only` with the intended provider and OAuth configuration.

| Variable | Use |
| --- | --- |
| `AWS_PROFILE`, `AWS_REGION` | Local AWS profile and explicit region override. The fallback region is `ap-south-1`. |
| `SANTA_STACK`, `SANTA_AUTH_PREFIX` | Stable stack prefix and optional unique Cognito domain prefix. |
| `SANTA_EMAIL_MODE`, `SANTA_EMAIL_FROM` | `off`, `ses`, or `resend`, and the verified From address for enabled sending. |
| `SANTA_EMAIL_IDENTITY` | Regional SES email or domain identity. Set it explicitly for a domain or a From address with a display name. |
| `SANTA_CONSENTING_TEST_RECIPIENTS` | Comma-separated consenting SES sandbox addresses used only by explicit verification preflight. |
| `SANTA_WEBSITE_URL`, `SANTA_SES_CONTACT` | Public HTTPS website and optional SES reviewer contact used only by the production-access request. |
| `SANTA_RESEND_SECRET_ARN` | Secrets Manager ARN. The secret value contains the raw Resend API key. |
| `SANTA_GOOGLE_CLIENT_ID`, `SANTA_GOOGLE_SECRET_ARN` | Google OAuth client ID and Secrets Manager ARN for the raw Google client secret. |

Provide administrative credentials via the AWS profile or SDK credential chain. CloudFormation resolves provider secrets from Secrets Manager. They are not placed in the React configuration, repository, or command output. Update the appropriate resource when rotating a dynamic reference. Creating paid services or purchasing a domain requires owner approval.

## Amazon SES

1. Run `npm run preflight` to see whether the region is in the sandbox and whether sending is enabled.
2. Set `SANTA_EMAIL_IDENTITY` to the sender address or existing domain. For a sandbox demo, also specify only addresses that agreed to receive verification and test mail. Run `npm run preflight -- --verify`. Each email identity owner must open the Amazon verification message and confirm it. For a domain, publish the SES-provided DNS records in a domain you control. [SES identity verification and sandbox restrictions](https://docs.aws.amazon.com/ses/latest/dg/getting-started-sending.html)
3. After release publishes a real website, set `SANTA_WEBSITE_URL` to its deployed origin and run `npm run preflight -- --request-production`. The AWS review is independent of sender verification and can outlast the deadline. If the account has a prior denial, use the AWS support case to review it. The sandbox demo can continue immediately with verified sender and recipient identities. [SES production-access review](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)
4. After AWS verifies the sender, set `SANTA_EMAIL_MODE=ses`, set `SANTA_EMAIL_FROM`, and redeploy. In sandbox, real sends remain limited to verified destination identities and AWS’s mailbox simulator. A simulator result validates event wiring only. [SES event publishing to SNS](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-sns.html)

### Confirm a real delivery

Sign in as the consenting account and opt in to **Exchange and assignment updates** in Account settings. Create an isolated exchange after email is enabled. Wait for the scheduled email worker and inspect the inbox and spam folder. For the assignment message, add real verified testing participants or use permitted cloud demo accounts, close registration and open the email link while signed out. Verify the browser signs in and reaches the authorized reveal. Confirm the email body and subject omit the recipient’s name.

For operator testing, `npm run test:cloud` provisions isolated temporary Cognito accounts and drives the deployed app with Chromium. Set `SANTA_LIVE_TEST_INBOX` only for a verified SES address whose owner has consented to the two test messages. The mail test records whether SES returns delivery events for registration and assignment-ready emails. The test stops if the inbox already belongs to a Cognito account, preserves that account, and removes only the identities it created.

From the same deployment checkout, set `SANTA_TEST_EMAIL` to the consenting Cognito address and `SANTA_TEST_GROUP` to the group ID from its URL, then run `npm run email:status`. It prints redacted event types, attempt counts, timestamps and statuses for that test account and group.

- **Accepted** means the provider accepted the request. **Delivered** means the provider reported handoff to the destination mail server. Opening the actual test inbox verifies receipt and placement independently.
- **Delayed**, **bounced**, **complained**, **failed**, **skipped**, and **unconfirmed** indicate distinct operational outcomes. The app retries explicit transient failures with backoff. An ambiguous SES send result is tracked as unconfirmed to avoid duplicate mail. SES can still report the final outcome later. Verified account mail is suppressed after a permanent bounce or complaint.
- **Bounced** can include an exhausted SES transient bounce. An exhausted transient bounce updates the message record without suppressing the address. [SES event data](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-contents.html)
- Notification jobs use stable keys. The send step checks current preferences and Cognito verification. Email jobs and private inbox entries expire after 180 days. Failure to send leaves the group state and in-app notice intact.

### Alternative providers

- **Resend** is implemented. Its test domain restricts real test sends to the account owner. General sending requires a verified sender domain. Use an existing approved account, store the API key in Secrets Manager, set `SANTA_EMAIL_MODE=resend`, and redeploy. The poller looks up delivery status by message ID. This version does not subscribe to later Resend complaint webhooks after a message reaches a terminal state. [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction) · [Resend delivery lookup](https://resend.com/guides/email/users-never-got-login-code)
- **Brevo** offers transactional sending on its free plan. Sender and domain authentication still apply, and free mailbox domains cannot be authenticated there. This option has been investigated and no adapter or account was provisioned. [Brevo plan limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) · [Brevo domain authentication](https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo-Brevo-code-DKIM-DMARC)

## Google sign-in

After the core deployment, create a Google OAuth **Web application** client. Add the Cognito hosted domain plus `/oauth2/idpresponse` as the authorized redirect URI. Include the test users if the consent screen is in testing. Save the Google secret in the account’s Secrets Manager, then set the client ID and secret ARN and redeploy. The frontend displays the Google option only on a build configured with the Google client. Cognito users retain separate subject identities. [AWS Google identity provider setup](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp.html)

## Operations and cleanup

CloudWatch retains Lambda logs for seven days. Both Lambdas log operation or error types without membership, addresses, reasons, or assignment graphs. Use CloudFormation Events for provisioning errors, Amplify Jobs for publication, and the worker log for deferred work. A change to a joining deadline becomes a new scheduled due time. The shared scheduler checks once per minute, and AWS invocation and indexing can add delay. Joining is closed at the authoritative deadline even if a draw has not run.

AWS can charge for hosting traffic and storage, requests, Lambda execution, DynamoDB, SES, SNS, log ingestion, and Secrets Manager. The design uses on-demand DynamoDB and creates no always-running compute. Check account credits and the [AWS pricing pages](https://aws.amazon.com/pricing/) before scaling.

Public API routes have separate throttle targets and the DynamoDB table and scheduled-work index have on-demand throughput targets. Browser polling is visibility-aware, list reads are bounded, and transactional daily quotas cover account creation of exchanges, joins, and outbound provider attempts. [Release verification](TEST_REPORT.md)

When teardown has been approved and production data is no longer needed, disable CloudFormation-managed deletion protection for the project’s DynamoDB table and Cognito user pool before deleting the backend stack and then the hosting stack. The private release bucket is retained. Review its contents and delete the project bucket separately when safe. Delete only project-specific SES identities and Secrets Manager secrets that are not shared. Do not delete the deployed entry before judging.
