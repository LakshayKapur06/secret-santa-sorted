import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { SESv2Client, GetAccountCommand, ListEmailIdentitiesCommand, CreateEmailIdentityCommand,
  PutAccountDetailsCommand } from '@aws-sdk/client-sesv2';

const region = await new STSClient({}).config.region().catch(() => 'ap-south-1');
const config = { region };
let identity;
try {
  identity = await new STSClient(config).send(new GetCallerIdentityCommand({}));
  console.log(JSON.stringify({ region, account: identity.Account, authenticated: true }));
} catch (error) {
  console.error(error.name === 'CredentialsProviderError'
    ? 'No AWS credentials were found. Connect an AWS CLI profile or export a short-lived session in your shell.'
    : 'AWS identity check failed: ' + error.name);
  process.exit(1);
}

const ses = new SESv2Client(config);
try {
  const { ProductionAccessEnabled, SendingEnabled, SendQuota, Details } = await ses.send(new GetAccountCommand({}));
  const { EmailIdentities } = await ses.send(new ListEmailIdentitiesCommand({ PageSize: 100 }));
  console.log(JSON.stringify({ region, productionAccess: ProductionAccessEnabled, sendingEnabled: SendingEnabled,
    reviewStatus: Details?.ReviewDetails?.Status, maxPerDay: SendQuota?.Max24HourSend,
    identitiesOnFirstPage: EmailIdentities?.length ?? 0,
    verifiedOnFirstPage: EmailIdentities?.filter(item => item.SendingEnabled).length ?? 0 }));
  if (process.argv.includes('--verify')) {
    const identities = [process.env.SANTA_EMAIL_IDENTITY,
      ...(process.env.SANTA_CONSENTING_TEST_RECIPIENTS?.split(',') ?? [])].filter(Boolean);
    if (!identities.length) throw new Error('MissingVerificationIdentities');
    for (const value of new Set(identities.map(item => item.trim()).filter(Boolean))) {
      try {
        await ses.send(new CreateEmailIdentityCommand({ EmailIdentity: value }));
        console.log('SES identity request created. Email identities must confirm the verification message.');
      } catch (error) {
        if (error.name !== 'AlreadyExistsException') throw error;
        console.log('SES identity already exists. Check its verification state in the regional console.');
      }
    }
  }
  if (process.argv.includes('--request-production') && !ProductionAccessEnabled) {
    if (['PENDING', 'GRANTED'].includes(Details?.ReviewDetails?.Status)) {
      console.log('SES production request already pending or granted.');
    } else if (Details?.ReviewDetails?.Status === 'DENIED') {
      throw new Error('ExistingDenialRequiresAccountReview');
    } else {
      const website = new URL(process.env.SANTA_WEBSITE_URL ?? '');
      if (website.protocol !== 'https:') throw new Error('PublicHttpsWebsiteRequired');
      await ses.send(new PutAccountDetailsCommand({ ProductionAccessEnabled: true, MailType: 'TRANSACTIONAL',
        WebsiteURL: website.origin, UseCaseDescription: 'Signed-in members opt in to Secret Santa event notifications. Messages concern group registration, assignment availability, withdrawal decisions, and reminders. Only verified account addresses are used. Settings allow per-category opt-out. Delivery events suppress subsequent sends to permanent bounces and complaints.',
        AdditionalContactEmailAddresses: process.env.SANTA_SES_CONTACT ? [process.env.SANTA_SES_CONTACT] : undefined }));
      console.log('SES production access request submitted. AWS review is pending.');
    }
  }
} catch (error) {
  console.error('SES preflight or requested action did not complete: ' + (error.name === 'Error' ? error.message : error.name));
  process.exitCode = 1;
}
