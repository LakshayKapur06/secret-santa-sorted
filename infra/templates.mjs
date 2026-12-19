const ref = name => ({ Ref: name });
const get = (resource, attribute) => ({ 'Fn::GetAtt': [resource, attribute] });
const sub = value => ({ 'Fn::Sub': value });
const equal = (value, expected) => ({ 'Fn::Equals': [value, expected] });
const when = (name, yes, no = ref('AWS::NoValue')) => ({ 'Fn::If': [name, yes, no] });
const resource = (Type, Properties, more = {}) => ({ Type, ...more, Properties });
const output = Value => ({ Value });
export const tags = [{ Key: 'Project', Value: 'secret-santa-sorted' }];
const tagMap = { Project: 'secret-santa-sorted' };
const grant = (Action, Resource, extra = {}) => ({ Effect: 'Allow', Action, Resource, ...extra });
const assume = (service, condition) => ({ Version: '2012-10-17', Statement: [{
  Effect: 'Allow', Principal: { Service: service }, Action: 'sts:AssumeRole', ...(condition ? { Condition: condition } : {}),
}] });

const branch = 'main';
const browserPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'",
  "font-src 'self'", "img-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'self'",
  "connect-src 'self' https://*.execute-api.${AWS::Region}.${AWS::URLSuffix} https://*.auth.${AWS::Region}.amazoncognito.com https://cognito-idp.${AWS::Region}.${AWS::URLSuffix}",
].join('; ');
const hostingHeaders = [
  'customHeaders:', '  - pattern: "**"', '    headers:',
  ...Object.entries({
    'Content-Security-Policy': browserPolicy,
    'Strict-Transport-Security': 'max-age=31536000',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  }).flatMap(([key, value]) => ['      - key: ' + JSON.stringify(key), '        value: ' + JSON.stringify(value)]),
  '  - pattern: "/app-config.json"', '    headers:', '      - key: "Cache-Control"', '        value: "no-store"',
].join('\n');

export const hosting = {
  AWSTemplateFormatVersion: '2010-09-09',
  Description: 'Secret Santa, Sorted static hosting and release artifacts',
  Resources: {
    Hosting: resource('AWS::Amplify::App', {
      Name: 'secret-santa-sorted', Platform: 'WEB', Tags: tags,
      CustomRules: [{ Source: '</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>',
        Target: '/index.html', Status: '200' }],
      CustomHeaders: sub(hostingHeaders),
    }),
    Branch: resource('AWS::Amplify::Branch', { AppId: get('Hosting', 'AppId'), BranchName: branch,
      Stage: 'PRODUCTION', EnableAutoBuild: false, Tags: tags }),
    Releases: resource('AWS::S3::Bucket', { Tags: tags,
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] },
      LifecycleConfiguration: { Rules: [{ Id: 'RemoveOldReleaseArtifacts', Status: 'Enabled', ExpirationInDays: 90 }] },
    }, { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' }),
    ReleasesTransport: resource('AWS::S3::BucketPolicy', { Bucket: ref('Releases'), PolicyDocument: {
      Version: '2012-10-17', Statement: [{ Effect: 'Deny', Principal: '*', Action: 's3:*',
        Resource: [get('Releases', 'Arn'), sub('${Releases.Arn}/*')],
        Condition: { Bool: { 'aws:SecureTransport': 'false', 'aws:PrincipalIsAWSService': 'false' } },
      }],
    } }),
  },
  Outputs: {
    AppId: output(get('Hosting', 'AppId')), Branch: output(branch), Artifacts: output(ref('Releases')),
    Origin: output(sub('https://main.${Hosting.DefaultDomain}')),
  },
};

const settings = names => Object.fromEntries(names.map(name => [name, { Type: 'String' }]));
const tableArn = get('Table', 'Arn');
const streamArn = get('Table', 'StreamArn');
const origin = ref('AppOrigin');
const fnApi = sub('${AWS::StackName}-api');
const fnWorker = sub('${AWS::StackName}-worker');
const topic = ref('DeliveryTopic');
const scheduleGroup = sub('${AWS::StackName}-jobs');
const scheduleGroupArn = sub('arn:${AWS::Partition}:scheduler:${AWS::Region}:${AWS::AccountId}:schedule-group/${AWS::StackName}-jobs');
const deliverySet = sub('${AWS::StackName}-delivery');
const authBase = sub('https://cognito-idp.${AWS::Region}.${AWS::URLSuffix}/${Pool}');
const emailMode = ref('EmailMode');
const tableActions = ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:Query'];
const prefixScope = prefixes => ({
  Condition: {
    'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': prefixes.map(prefix => prefix + '#*') },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  },
});

function lambdaRole(logicalLog, additional = []) {
  return resource('AWS::IAM::Role', { AssumeRolePolicyDocument: assume('lambda.amazonaws.com'), Tags: tags,
    Policies: [{ PolicyName: 'Application', PolicyDocument: { Version: '2012-10-17', Statement: [
      grant(['logs:CreateLogStream', 'logs:PutLogEvents'], get(logicalLog, 'Arn')),
      ...additional,
    ] } }],
  });
}

function lambda(logicalRole, logicalLog, name, handler, timeout, variables = {}) {
  return resource('AWS::Lambda::Function', {
    FunctionName: name, Runtime: 'nodejs22.x', Handler: 'index.' + handler, Timeout: timeout, MemorySize: 384,
    Role: get(logicalRole, 'Arn'), Code: { S3Bucket: ref('ArtifactBucket'), S3Key: ref('ArtifactKey') },
    Environment: { Variables: { TABLE: ref('Table'), CLIENT_ID: ref('Client'), POOL_ID: ref('Pool'),
      APP_ORIGIN: origin, ...variables } }, Tags: tags,
  }, { DependsOn: logicalLog });
}

function log(name) {
  return resource('AWS::Logs::LogGroup', {
    LogGroupName: { 'Fn::Join': ['', ['/aws/lambda/', name]] }, RetentionInDays: 7, Tags: tags,
  });
}

function route(RouteKey, authorized = false) {
  return resource('AWS::ApiGatewayV2::Route', { ApiId: ref('Http'), RouteKey,
    Target: sub('integrations/${HttpIntegration}'), AuthorizationType: authorized ? 'JWT' : 'NONE',
    ...(authorized ? { AuthorizerId: ref('Authorizer'), AuthorizationScopes: ['openid'] } : {}) });
}

export const backend = {
  AWSTemplateFormatVersion: '2010-09-09',
  Description: 'Secret Santa, Sorted authenticated API, scheduled draws, private inbox and email worker',
  Parameters: {
    ...settings(['AppOrigin', 'AuthPrefix', 'ArtifactBucket', 'ArtifactKey']),
    EmailMode: { Type: 'String', Default: 'off', AllowedValues: ['off', 'ses', 'resend'] },
    EmailFrom: { Type: 'String', Default: '' }, SesIdentity: { Type: 'String', Default: '' },
    ResendSecretArn: { Type: 'String', Default: '' }, GoogleClientId: { Type: 'String', Default: '' },
    GoogleSecretArn: { Type: 'String', Default: '' },
  },
  Conditions: {
    UseSes: equal(emailMode, 'ses'), UseResend: equal(emailMode, 'resend'),
    UseGoogle: { 'Fn::Not': [equal(ref('GoogleClientId'), '')] },
  },
  Resources: {
    Pool: resource('AWS::Cognito::UserPool', {
      UserPoolName: sub('${AWS::StackName}-members'), UserPoolTier: 'LITE',
      DeletionProtection: 'ACTIVE',
      UsernameAttributes: ['email'], AutoVerifiedAttributes: ['email'],
      UsernameConfiguration: { CaseSensitive: false },
      UserAttributeUpdateSettings: { AttributesRequireVerificationBeforeUpdate: ['email'] },
      Policies: { PasswordPolicy: { MinimumLength: 10, RequireLowercase: true, RequireUppercase: true,
        RequireNumbers: true, RequireSymbols: false } },
      AccountRecoverySetting: { RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }] },
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
      UserPoolTags: tagMap,
    }),
    Google: resource('AWS::Cognito::UserPoolIdentityProvider', {
      UserPoolId: ref('Pool'), ProviderName: 'Google', ProviderType: 'Google',
      ProviderDetails: {
        client_id: ref('GoogleClientId'), client_secret: sub('{{resolve:secretsmanager:${GoogleSecretArn}:SecretString}}'),
        authorize_scopes: 'openid email profile',
      },
      AttributeMapping: { email: 'email', email_verified: 'email_verified', name: 'name' },
    }, { Condition: 'UseGoogle' }),
    Client: resource('AWS::Cognito::UserPoolClient', {
      UserPoolId: ref('Pool'), ClientName: 'secret-santa-web', GenerateSecret: false,
      AllowedOAuthFlowsUserPoolClient: true, AllowedOAuthFlows: ['code'],
      AllowedOAuthScopes: ['openid', 'email', 'profile'],
      SupportedIdentityProviders: ['COGNITO', when('UseGoogle', ref('Google'))],
      CallbackURLs: [sub('${AppOrigin}/auth/callback')], LogoutURLs: [sub('${AppOrigin}/')],
      PreventUserExistenceErrors: 'ENABLED', EnableTokenRevocation: true,
      AccessTokenValidity: 30, IdTokenValidity: 30, RefreshTokenValidity: 1,
      TokenValidityUnits: { AccessToken: 'minutes', IdToken: 'minutes', RefreshToken: 'days' },
    }),
    Domain: resource('AWS::Cognito::UserPoolDomain', { UserPoolId: ref('Pool'), Domain: ref('AuthPrefix'), ManagedLoginVersion: 1 }),
    LoginBrand: resource('AWS::Cognito::UserPoolUICustomizationAttachment', {
      UserPoolId: ref('Pool'), ClientId: ref('Client'),
      CSS: [
        '.banner-customizable { background-color: #101d3c; padding: 17px 0; }',
        '.submitButton-customizable { background-color: #9bdcff; color: #0b1632; font-weight: bold; }',
        '.submitButton-customizable:hover { background-color: #d5f2ff; color: #0b1632; }',
        '.inputField-customizable:focus { border-color: #365583; }',
      ].join('\n'),
    }, { DependsOn: 'Domain' }),
    Table: resource('AWS::DynamoDB::Table', {
      BillingMode: 'PAY_PER_REQUEST',
      DeletionProtectionEnabled: true,
      OnDemandThroughput: { MaxReadRequestUnits: 750, MaxWriteRequestUnits: 1000 },
      AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' },
        { AttributeName: 'queue', AttributeType: 'S' }, { AttributeName: 'due', AttributeType: 'N' }],
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
      GlobalSecondaryIndexes: [{ IndexName: 'ScheduledWork', KeySchema: [{ AttributeName: 'queue', KeyType: 'HASH' },
        { AttributeName: 'due', KeyType: 'RANGE' }], Projection: { ProjectionType: 'KEYS_ONLY' },
        OnDemandThroughput: { MaxReadRequestUnits: 100, MaxWriteRequestUnits: 200 } }],
      StreamSpecification: { StreamViewType: 'KEYS_ONLY' },
      TimeToLiveSpecification: { AttributeName: 'expires', Enabled: true }, Tags: tags,
    }),
    ApiLog: log(fnApi), WorkerLog: log(fnWorker),
    ApiRole: lambdaRole('ApiLog', [
      grant(['dynamodb:GetItem', 'dynamodb:Query'], tableArn, prefixScope(['group', 'user', 'invite'])),
      grant('dynamodb:PutItem', tableArn, prefixScope(['group', 'user', 'invite', 'event'])),
      grant('dynamodb:DeleteItem', tableArn, prefixScope(['user', 'invite'])),
    ]),
    WorkerRole: lambdaRole('WorkerLog', [
      grant(tableActions, tableArn),
      grant('dynamodb:Query', sub('${Table.Arn}/index/ScheduledWork')),
      grant(['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator'], streamArn),
      grant('dynamodb:ListStreams', '*'),
      grant('cognito-idp:AdminGetUser', get('Pool', 'Arn')),
      when('UseSes', grant('ses:SendEmail', [
        sub('arn:${AWS::Partition}:ses:${AWS::Region}:${AWS::AccountId}:identity/${SesIdentity}'),
        sub('arn:${AWS::Partition}:ses:${AWS::Region}:${AWS::AccountId}:configuration-set/${AWS::StackName}-delivery'),
      ], { Condition: { StringEquals: { 'ses:ApiVersion': '2' } } })),
    ]),
    ApiFunction: lambda('ApiRole', 'ApiLog', fnApi, 'api', 15),
    WorkerFunction: lambda('WorkerRole', 'WorkerLog', fnWorker, 'worker', 120, {
      EMAIL_MODE: emailMode, EMAIL_FROM: ref('EmailFrom'), SES_SET: when('UseSes', deliverySet),
      RESEND_KEY: when('UseResend', sub('{{resolve:secretsmanager:${ResendSecretArn}:SecretString}}')),
      DELIVERY_TOPIC: when('UseSes', topic),
    }),
    Stream: resource('AWS::Lambda::EventSourceMapping', {
      EventSourceArn: streamArn, FunctionName: ref('WorkerFunction'), StartingPosition: 'LATEST',
      BatchSize: 10, MaximumRetryAttempts: 5, BisectBatchOnFunctionError: true,
      FilterCriteria: { Filters: [{ Pattern: JSON.stringify({
        eventName: ['INSERT'], dynamodb: { Keys: { pk: { S: [{ prefix: 'event#' }] }, sk: { S: ['outbox'] } } },
      }) }] },
    }),
    Http: resource('AWS::ApiGatewayV2::Api', { Name: sub('${AWS::StackName}-http'), ProtocolType: 'HTTP',
      CorsConfiguration: { AllowOrigins: [origin], AllowMethods: ['GET', 'POST', 'PUT', 'OPTIONS'],
        AllowHeaders: ['authorization', 'content-type'], MaxAge: 600 }, Tags: tagMap }),
    HttpStage: resource('AWS::ApiGatewayV2::Stage', {
      ApiId: ref('Http'), StageName: '$default', AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingBurstLimit: 50, ThrottlingRateLimit: 20 },
      RouteSettings: {
        'GET /health': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 3 },
        'GET /invites/{token}': { ThrottlingBurstLimit: 25, ThrottlingRateLimit: 6 },
      }, Tags: tagMap,
    }, { DependsOn: ['HealthRoute', 'InvitePreviewRoute', 'OptionsRoute', 'DefaultRoute'] }),
    Authorizer: resource('AWS::ApiGatewayV2::Authorizer', {
      ApiId: ref('Http'), Name: 'CognitoAccess', AuthorizerType: 'JWT',
      IdentitySource: ['$request.header.Authorization'],
      JwtConfiguration: { Audience: [ref('Client')], Issuer: authBase },
    }),
    HttpIntegration: resource('AWS::ApiGatewayV2::Integration', {
      ApiId: ref('Http'), IntegrationType: 'AWS_PROXY', IntegrationMethod: 'POST', PayloadFormatVersion: '2.0',
      IntegrationUri: sub('arn:${AWS::Partition}:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/${ApiFunction.Arn}/invocations'),
    }),
    HealthRoute: route('GET /health'), InvitePreviewRoute: route('GET /invites/{token}'),
    OptionsRoute: route('OPTIONS /{proxy+}'), DefaultRoute: route('$default', true),
    ApiPermission: resource('AWS::Lambda::Permission', {
      FunctionName: ref('ApiFunction'), Action: 'lambda:InvokeFunction', Principal: 'apigateway.amazonaws.com',
      SourceArn: sub('arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Http}/*/*'),
    }),
    Jobs: resource('AWS::Scheduler::ScheduleGroup', { Name: scheduleGroup, Tags: tags }),
    SchedulerRole: resource('AWS::IAM::Role', {
      AssumeRolePolicyDocument: assume('scheduler.amazonaws.com', {
        StringEquals: { 'aws:SourceAccount': ref('AWS::AccountId') }, ArnEquals: { 'aws:SourceArn': scheduleGroupArn },
      }), Tags: tags,
      Policies: [{ PolicyName: 'RunExchangeJobs', PolicyDocument: { Version: '2012-10-17', Statement: [
        grant('lambda:InvokeFunction', get('WorkerFunction', 'Arn')),
      ] } }],
    }),
    MinuteJobs: resource('AWS::Scheduler::Schedule', {
      GroupName: ref('Jobs'), ScheduleExpression: 'rate(1 minute)', FlexibleTimeWindow: { Mode: 'OFF' },
      Target: { Arn: get('WorkerFunction', 'Arn'), RoleArn: get('SchedulerRole', 'Arn'),
        Input: '{"source":"secret-santa.scheduler"}', RetryPolicy: { MaximumRetryAttempts: 2, MaximumEventAgeInSeconds: 300 } },
    }),
    DeliveryTopic: resource('AWS::SNS::Topic', { Tags: tags }, { Condition: 'UseSes' }),
    DeliveryPolicy: resource('AWS::SNS::TopicPolicy', { Topics: [topic], PolicyDocument: {
      Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ses.amazonaws.com' },
        Action: 'sns:Publish', Resource: topic, Condition: { StringEquals: { 'aws:SourceAccount': ref('AWS::AccountId') },
          ArnEquals: { 'aws:SourceArn': sub('arn:${AWS::Partition}:ses:${AWS::Region}:${AWS::AccountId}:configuration-set/${AWS::StackName}-delivery') } } }],
    } }, { Condition: 'UseSes' }),
    DeliverySet: resource('AWS::SES::ConfigurationSet', { Name: deliverySet,
      DeliveryOptions: { TlsPolicy: 'REQUIRE' },
      SuppressionOptions: { SuppressedReasons: ['BOUNCE', 'COMPLAINT'] }, Tags: tags,
    }, { Condition: 'UseSes' }),
    DeliveryEvents: resource('AWS::SES::ConfigurationSetEventDestination', {
      ConfigurationSetName: ref('DeliverySet'), EventDestination: { Name: 'application-delivery', Enabled: true,
        MatchingEventTypes: ['DELIVERY', 'BOUNCE', 'COMPLAINT', 'REJECT', 'RENDERING_FAILURE', 'DELIVERY_DELAY'],
        SnsDestination: { TopicARN: topic } },
    }, { Condition: 'UseSes', DependsOn: 'DeliveryPolicy' }),
    DeliveryPermission: resource('AWS::Lambda::Permission', {
      FunctionName: ref('WorkerFunction'), Action: 'lambda:InvokeFunction', Principal: 'sns.amazonaws.com', SourceArn: topic,
    }, { Condition: 'UseSes' }),
    DeliverySubscription: resource('AWS::SNS::Subscription', {
      TopicArn: topic, Protocol: 'lambda', Endpoint: get('WorkerFunction', 'Arn'),
    }, { Condition: 'UseSes', DependsOn: 'DeliveryPermission' }),
  },
  Outputs: {
    Api: output(get('Http', 'ApiEndpoint')), Issuer: output(authBase),
    Cognito: output(sub('https://${AuthPrefix}.auth.${AWS::Region}.amazoncognito.com')),
    Pool: output(ref('Pool')), ClientId: output(ref('Client')), Table: output(ref('Table')),
  },
};
