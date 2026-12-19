import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { AmplifyClient, CreateDeploymentCommand, GetJobCommand, StartDeploymentCommand } from '@aws-sdk/client-amplify';
import { CloudFormationClient, CreateStackCommand, DescribeStackEventsCommand, DescribeStacksCommand,
  UpdateStackCommand, ValidateTemplateCommand, waitUntilStackCreateComplete, waitUntilStackUpdateComplete } from '@aws-sdk/client-cloudformation';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { GetAccountCommand, GetEmailIdentityCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { backend, hosting, tags } from '../infra/templates.mjs';

const packageRoot = resolve('.local/release');
const lambdaPath = resolve(packageRoot, 'lambda');
const awsRegion = await new STSClient({}).config.region().catch(() => 'ap-south-1');
const config = { region: awsRegion };
const stack = process.env.SANTA_STACK || 'secret-santa-sorted';
const mode = process.env.SANTA_EMAIL_MODE || 'off';
const googleClientId = process.env.SANTA_GOOGLE_CLIENT_ID || '';
const googleSecretArn = process.env.SANTA_GOOGLE_SECRET_ARN || '';
const transactionalFrom = process.env.SANTA_EMAIL_FROM || '';
const sesIdentity = process.env.SANTA_EMAIL_IDENTITY || transactionalFrom;
const resendSecretArn = process.env.SANTA_RESEND_SECRET_ARN || '';
const preparing = process.argv.includes('--prepare');
const publishOnly = process.argv.includes('--publish-only');
const backendOnly = process.argv.includes('--backend-only');

class DeploymentError extends Error {}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new DeploymentError(command + ' did not complete.');
}

async function zip(directory, file) {
  await rm(file, { force: true });
  // Amplify maps ZIP member names to hosted paths. Archive top-level entries without a "./" prefix.
  const entries = await readdir(directory);
  if (process.platform === 'win32') run('tar.exe', ['-a', '-cf', file, '-C', directory, '--', ...entries]);
  else {
    const result = spawnSync('zip', ['-q', '-r', file, ...entries], { cwd: directory, stdio: 'inherit' });
    if (result.error || result.status !== 0) throw new DeploymentError('zip did not complete.');
  }
}

async function describe(client, name) {
  try { return (await client.send(new DescribeStacksCommand({ StackName: name }))).Stacks?.[0]; }
  catch (error) { if (error.name !== 'ValidationError' || !/does not exist/i.test(error.message)) throw error; }
}

async function applyStack(client, name, template, values) {
  const TemplateBody = JSON.stringify(template);
  await client.send(new ValidateTemplateCommand({ TemplateBody }));
  const existing = await describe(client, name);
  const params = {
    StackName: name, TemplateBody, Capabilities: ['CAPABILITY_IAM'],
    Tags: tags,
    Parameters: Object.entries(values).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })),
  };
  try {
    if (!existing) {
      await client.send(new CreateStackCommand(params));
      await waitUntilStackCreateComplete({ client, maxWaitTime: 1200 }, { StackName: name });
    } else {
      try {
        await client.send(new UpdateStackCommand(params));
        await waitUntilStackUpdateComplete({ client, maxWaitTime: 1200 }, { StackName: name });
      } catch (error) {
        if (error.name !== 'ValidationError' || !/no updates are to be performed/i.test(error.message)) throw error;
      }
    }
  } catch (error) {
    try {
      const events = await client.send(new DescribeStackEventsCommand({ StackName: name }));
      for (const entry of events.StackEvents?.filter(event => event.ResourceStatus?.endsWith('_FAILED')).slice(0, 5) ?? []) {
        const reason = entry.ResourceStatusReason?.replace(/[\w.+-]+@[\w.-]+/g, '[email]');
        console.error(entry.LogicalResourceId, entry.ResourceStatus, reason);
      }
    } catch { /* Preserve the original deployment error. */ }
    throw error;
  }
  return outputs(await describe(client, name));
}

const outputs = details => Object.fromEntries(details.Outputs.map(({ OutputKey, OutputValue }) => [OutputKey, OutputValue]));

async function amplifyDeploy(app, zipFile) {
  const client = new AmplifyClient(config);
  const branch = { appId: app.AppId, branchName: app.Branch };
  const deployment = await client.send(new CreateDeploymentCommand(branch));
  const upload = await fetch(deployment.zipUploadUrl, { method: 'PUT', body: await readFile(zipFile),
    signal: AbortSignal.timeout(90_000) });
  if (!upload.ok) throw new DeploymentError('Amplify asset upload returned HTTP ' + upload.status);
  await client.send(new StartDeploymentCommand({ ...branch, jobId: deployment.jobId }));
  for (let attempt = 0; attempt < 90; attempt++) {
    const status = (await client.send(new GetJobCommand({ ...branch, jobId: deployment.jobId }))).job?.summary?.status;
    if (status === 'SUCCEED') return deployment.jobId;
    if (status === 'FAILED' || status === 'CANCELLED') throw new DeploymentError('Amplify deployment ' + status.toLowerCase());
    await new Promise(done => setTimeout(done, 8_000));
  }
  throw new DeploymentError('Amplify deployment polling timed out. Check the current branch job.');
}

async function smoke(app, data) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const request = url => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const [home, deepLink, configResponse, health, denied, signIn, preflight] = await Promise.all([
        request(app.Origin + '/'), request(app.Origin + '/notifications'), request(app.Origin + '/app-config.json'),
        request(data.Api + '/health'), request(data.Api + '/notifications'),
        request(data.Cognito + '/oauth2/authorize?' + new URLSearchParams({
          client_id: data.ClientId, response_type: 'code', redirect_uri: app.Origin + '/auth/callback',
          scope: 'openid email profile', code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update('secret-santa-deployment-health-probe').digest('base64url'),
        })),
        fetch(data.Api + '/profile', { method: 'OPTIONS', signal: AbortSignal.timeout(8000), headers: {
          Origin: app.Origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization',
        } }),
      ]);
      const configMatches = configResponse.ok && (await configResponse.json()).api === data.Api;
      const browserPolicy = home.headers.get('content-security-policy');
      if (home.ok && (await home.text()).includes('Secret Santa, Sorted') &&
          deepLink.ok && (await deepLink.text()).includes('id="root"') && configMatches &&
          browserPolicy?.includes("script-src 'self'") && browserPolicy.includes("frame-ancestors 'none'") &&
          home.headers.get('strict-transport-security')?.includes('max-age=') &&
          health.ok && (await health.json()).status === 'ok' && denied.status === 401 && signIn.ok &&
          (await signIn.text()).includes('name="password"') && preflight.ok &&
          preflight.headers.get('access-control-allow-origin') === app.Origin) {
        console.log('Live smoke passed: home, deep link, browser security headers, runtime config, API health, anonymous access denial, Cognito sign-in page, CORS preflight.');
        return;
      }
    } catch { /* Wait for the hosting and Cognito endpoints to propagate. */ }
    await new Promise(done => setTimeout(done, 10_000));
  }
  throw new DeploymentError('Live HTTP smoke checks did not all pass.');
}

function buildSite() {
  run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']);
  run(process.execPath, ['node_modules/vite/bin/vite.js', 'build']);
}

async function releaseSite(app, data, emailMode, google) {
  let emailSandbox;
  if (emailMode === 'ses') {
    try {
      const ses = new SESv2Client({ ...config, maxAttempts: 1, requestHandler: { requestTimeout: 5_000 } });
      const account = await ses.send(new GetAccountCommand({}));
      emailSandbox = account.ProductionAccessEnabled === false;
    } catch { /* SES status permissions must not block a frontend release. */ }
  }
  await writeFile('dist/app-config.json', JSON.stringify({ api: data.Api, issuer: data.Issuer, cognito: data.Cognito,
    clientId: data.ClientId, emailMode, emailSandbox, google }));
  const siteZip = resolve(packageRoot, 'site.zip');
  await zip(resolve('dist'), siteZip);
  const job = await amplifyDeploy(app, siteZip);
  const metadata = { region: awsRegion, stack, app, data, job, emailMode, deployedAt: new Date().toISOString() };
  await writeFile('.local/aws-deployment.json', JSON.stringify(metadata, null, 2));
  console.log('Amplify deployed ' + app.Origin);
  await smoke(app, data);
}

async function main() {
  if (!/^[a-z][a-z0-9-]{2,34}$/.test(stack)) throw new DeploymentError('Choose a lowercase SANTA_STACK of 3 to 35 characters.');
  if (publishOnly) {
    const cfn = new CloudFormationClient(config);
    const [hostingStack, backendStack] = await Promise.all([
      describe(cfn, stack + '-hosting'), describe(cfn, stack + '-backend'),
    ]);
    const ready = new Set(['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE']);
    if (!ready.has(hostingStack?.StackStatus) || !ready.has(backendStack?.StackStatus)) {
      throw new DeploymentError('Wait for both CloudFormation stacks to finish before republishing.');
    }
    const params = Object.fromEntries(backendStack.Parameters.map(({ ParameterKey, ParameterValue }) => [ParameterKey, ParameterValue]));
    await mkdir(packageRoot, { recursive: true });
    buildSite();
    return releaseSite(outputs(hostingStack), outputs(backendStack), params.EmailMode, Boolean(params.GoogleClientId));
  }
  if (!['off', 'ses', 'resend'].includes(mode)) throw new DeploymentError('SANTA_EMAIL_MODE must be off, ses or resend.');
  if (Boolean(googleClientId) !== Boolean(googleSecretArn)) throw new DeploymentError('Specify both Google settings or leave both empty.');
  if (mode !== 'off' && !transactionalFrom) throw new DeploymentError('Configure the verified sender before enabling email.');
  if (mode === 'resend' && !resendSecretArn) throw new DeploymentError('Set the ARN of the Secrets Manager secret containing the Resend key.');
  let identity;
  if (!preparing) {
    identity = await new STSClient(config).send(new GetCallerIdentityCommand({}));
    if (mode === 'ses') {
      const record = await new SESv2Client(config).send(new GetEmailIdentityCommand({ EmailIdentity: sesIdentity }));
      if (!record.VerifiedForSendingStatus) throw new DeploymentError('SES does not yet authorize the sender identity. Deploy the core with email off.');
    }
  }

  await mkdir(lambdaPath, { recursive: true });
  await writeFile(resolve(packageRoot, 'hosting.json'), JSON.stringify(hosting, null, 2));
  await writeFile(resolve(packageRoot, 'backend.json'), JSON.stringify(backend, null, 2));
  await build({ absWorkingDir: resolve('.'), entryPoints: [resolve('server/lambda.mjs')], outfile: resolve(lambdaPath, 'index.js'),
    platform: 'node', bundle: true, format: 'cjs', target: 'node22', minify: true, legalComments: 'none' });
  const lambdaZip = resolve(packageRoot, 'lambda.zip');
  await zip(lambdaPath, lambdaZip);
  if (!backendOnly || preparing) buildSite();
  if (preparing) {
    console.log('Prepared CloudFormation templates, Lambda ZIP and frontend build locally; no AWS calls made.');
    return;
  }

  const cfn = new CloudFormationClient(config);
  const app = await applyStack(cfn, stack + '-hosting', hosting, {});
  const code = await readFile(lambdaZip);
  const key = 'lambda/' + createHash('sha256').update(code).digest('hex') + '.zip';
  await new S3Client(config).send(new PutObjectCommand({ Bucket: app.Artifacts, Key: key, Body: code, ContentType: 'application/zip' }));
  const authPrefix = process.env.SANTA_AUTH_PREFIX || stack + '-' + identity.Account;
  const data = await applyStack(cfn, stack + '-backend', backend, {
    AppOrigin: app.Origin, AuthPrefix: authPrefix, ArtifactBucket: app.Artifacts, ArtifactKey: key,
    EmailMode: mode, EmailFrom: transactionalFrom, SesIdentity: mode === 'ses' ? sesIdentity : '',
    ResendSecretArn: resendSecretArn, GoogleClientId: googleClientId, GoogleSecretArn: googleSecretArn,
  });
  if (backendOnly) {
    console.log('Updated the AWS backend stack.');
    return;
  }
  await releaseSite(app, data, mode, Boolean(googleClientId));
}

try {
  await main();
} catch (error) {
  console.error(error instanceof DeploymentError ? error.message : error.name === 'CredentialsProviderError'
    ? 'AWS credentials are missing. Connect an AWS profile or short-lived session.' : 'Deployment stopped: ' + error.name);
  process.exitCode = 1;
}
