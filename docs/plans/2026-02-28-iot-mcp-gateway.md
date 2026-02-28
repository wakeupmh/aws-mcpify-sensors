# IoT Core MCP Gateway Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Expose AWS IoT Core (ESP32 humidity + moisture sensors) as an MCP server via AgentCore Gateway using 4 Lambda functions and Cognito JWT auth.

**Architecture:** Three CDK stacks (AuthStack → LambdaStack → GatewayStack). Each Lambda wraps one IoT Core operation and is registered as an MCP tool on the Gateway. Cognito issues JWTs the Gateway validates on every tool call.

**Tech Stack:** AWS CDK v2 (TypeScript), AWS SDK v3, Jest + aws-sdk-client-mock, NodejsFunction (esbuild bundling), Node.js 20.x

---

## Task 1: Initialize CDK Project

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `cdk.json`
- Create: `bin/app.ts`

**Step 1: Create package.json**

```json
{
  "name": "aws-mcpify-sensors",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "build": "tsc",
    "test": "jest",
    "cdk": "cdk"
  },
  "dependencies": {
    "aws-cdk-lib": "^2.170.0",
    "constructs": "^10.0.0",
    "@aws-sdk/client-iot-data-plane": "^3.0.0",
    "@aws-sdk/client-iot": "^3.0.0"
  },
  "devDependencies": {
    "@types/jest": "^29.0.0",
    "@types/node": "^20.0.0",
    "aws-cdk": "^2.170.0",
    "aws-sdk-client-mock": "^4.0.0",
    "aws-sdk-client-mock-jest": "^4.0.0",
    "jest": "^29.0.0",
    "ts-jest": "^29.0.0",
    "typescript": "~5.5.0"
  },
  "jest": {
    "testEnvironment": "node",
    "preset": "ts-jest",
    "setupFilesAfterFramework": ["aws-sdk-client-mock-jest"]
  }
}
```

**Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "lib": ["es2020"],
    "declaration": true,
    "strict": true,
    "noImplicitAny": true,
    "strictNullChecks": true,
    "noImplicitThis": true,
    "alwaysStrict": true,
    "outDir": "dist",
    "rootDir": ".",
    "esModuleInterop": true,
    "experimentalDecorators": true
  },
  "exclude": ["node_modules", "dist"]
}
```

**Step 3: Create cdk.json**

```json
{
  "app": "npx ts-node --prefer-ts-exts bin/app.ts",
  "watch": {
    "include": ["**"],
    "exclude": ["README.md", "cdk*.json", "**/*.d.ts", "**/*.js", "tsconfig.json", "package*.json", "yarn.lock", "node_modules", "test"]
  },
  "context": {
    "@aws-cdk/aws-lambda:recognizeLayerVersion": true,
    "@aws-cdk/core:stackRelativeExports": true
  }
}
```

**Step 4: Create bin/app.ts**

```typescript
#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { AuthStack } from "../lib/stacks/auth-stack";
import { LambdaStack } from "../lib/stacks/lambda-stack";
import { GatewayStack } from "../lib/stacks/gateway-stack";

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
};

const authStack = new AuthStack(app, "SensorsAuthStack", { env });
const lambdaStack = new LambdaStack(app, "SensorsLambdaStack", { env });
new GatewayStack(app, "SensorsGatewayStack", {
  env,
  userPoolArn: authStack.userPoolArn,
  userPoolClientId: authStack.userPoolClientId,
  cognitoDiscoveryUrl: authStack.discoveryUrl,
  lambdas: lambdaStack.lambdas,
});
```

**Step 5: Install dependencies**

```bash
npm install
```

Expected: `node_modules/` created, no errors.

**Step 6: Commit**

```bash
git add package.json tsconfig.json cdk.json bin/
git commit -m "feat: initialize CDK project"
```

---

## Task 2: AuthStack — Cognito User Pool

**Files:**
- Create: `lib/stacks/auth-stack.ts`

**Step 1: Create auth-stack.ts**

```typescript
import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";

export class AuthStack extends cdk.Stack {
  public readonly userPoolArn: string;
  public readonly userPoolClientId: string;
  public readonly discoveryUrl: string;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    const userPool = new cognito.UserPool(this, "SensorsUserPool", {
      userPoolName: "sensors-user-pool",
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const client = new cognito.UserPoolClient(this, "SensorsUserPoolClient", {
      userPool,
      userPoolClientName: "sensors-agent-client",
      generateSecret: true,
      oAuth: {
        flows: { clientCredentials: true },
        scopes: [cognito.OAuthScope.custom("sensors/invoke")],
      },
    });

    const domain = new cognito.UserPoolDomain(this, "SensorsUserPoolDomain", {
      userPool,
      cognitoDomain: {
        domainPrefix: `sensors-${this.account}`,
      },
    });

    // Resource server for client credentials scope
    new cognito.UserPoolResourceServer(this, "SensorsResourceServer", {
      userPool,
      identifier: "sensors",
      scopes: [
        {
          scopeName: "invoke",
          scopeDescription: "Invoke IoT MCP tools",
        },
      ],
    });

    this.userPoolArn = userPool.userPoolArn;
    this.userPoolClientId = client.userPoolClientId;
    this.discoveryUrl = `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}/.well-known/openid-configuration`;

    new cdk.CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
    new cdk.CfnOutput(this, "UserPoolClientId", { value: client.userPoolClientId });
    new cdk.CfnOutput(this, "DiscoveryUrl", { value: this.discoveryUrl });
    new cdk.CfnOutput(this, "CognitoDomain", {
      value: `https://${domain.domainName}.auth.${this.region}.amazoncognito.com`,
    });
  }
}
```

**Step 2: Verify TypeScript compiles**

```bash
npx tsc --noEmit
```

Expected: no errors.

**Step 3: Commit**

```bash
git add lib/stacks/auth-stack.ts
git commit -m "feat: add AuthStack with Cognito User Pool"
```

---

## Task 3: Lambda — get-sensor-readings (TDD)

**Files:**
- Create: `lib/lambda/get-sensor-readings/index.ts`
- Create: `lib/lambda/get-sensor-readings/index.test.ts`

**Step 1: Write the failing test**

Create `lib/lambda/get-sensor-readings/index.test.ts`:

```typescript
import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import {
  IoTDataPlaneClient,
  GetThingShadowCommand,
} from "@aws-sdk/client-iot-data-plane";
import { handler } from "./index";

const iotMock = mockClient(IoTDataPlaneClient);

beforeEach(() => iotMock.reset());

const makeShadow = (reported: object) =>
  Buffer.from(JSON.stringify({ state: { reported } }));

test("returns humidity and moisture from device shadow", async () => {
  iotMock.on(GetThingShadowCommand).resolves({
    payload: makeShadow({ humidity: 62.3, moisture: 41.7, timestamp: 1709123456 }),
  });

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toEqual({ humidity: 62.3, moisture: 41.7, timestamp: 1709123456 });
  expect(iotMock).toHaveReceivedCommandWith(GetThingShadowCommand, {
    thingName: "esp32-01",
  });
});

test("returns device_not_found when thing does not exist", async () => {
  const err = Object.assign(new Error("Not found"), {
    name: "ResourceNotFoundException",
  });
  iotMock.on(GetThingShadowCommand).rejects(err);

  const result = await handler({ thingName: "ghost" });

  expect(result).toEqual({ error: "device_not_found", thingName: "ghost" });
});

test("returns shadow_not_initialized when shadow payload is missing", async () => {
  iotMock.on(GetThingShadowCommand).resolves({ payload: undefined });

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toEqual({ error: "shadow_not_initialized", thingName: "esp32-01" });
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(GetThingShadowCommand).rejects(new Error("timeout"));

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toMatchObject({ error: "iot_error", message: "timeout" });
});
```

**Step 2: Run tests — verify they fail**

```bash
npx jest lib/lambda/get-sensor-readings --no-coverage
```

Expected: FAIL — `Cannot find module './index'`

**Step 3: Write minimal implementation**

Create `lib/lambda/get-sensor-readings/index.ts`:

```typescript
import {
  IoTDataPlaneClient,
  GetThingShadowCommand,
} from "@aws-sdk/client-iot-data-plane";

const client = new IoTDataPlaneClient({});

export const handler = async (event: { thingName: string }) => {
  const { thingName } = event;
  try {
    const response = await client.send(
      new GetThingShadowCommand({ thingName })
    );

    if (!response.payload) {
      return { error: "shadow_not_initialized", thingName };
    }

    const shadow = JSON.parse(Buffer.from(response.payload).toString());
    return shadow.state.reported as {
      humidity: number;
      moisture: number;
      timestamp: number;
    };
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return { error: "device_not_found", thingName };
    }
    return { error: "iot_error", message: e.message };
  }
};
```

**Step 4: Run tests — verify they pass**

```bash
npx jest lib/lambda/get-sensor-readings --no-coverage
```

Expected: PASS — 4 tests passed.

**Step 5: Commit**

```bash
git add lib/lambda/get-sensor-readings/
git commit -m "feat: add get-sensor-readings Lambda"
```

---

## Task 4: Lambda — publish-command (TDD)

**Files:**
- Create: `lib/lambda/publish-command/index.ts`
- Create: `lib/lambda/publish-command/index.test.ts`

**Step 1: Write the failing test**

Create `lib/lambda/publish-command/index.test.ts`:

```typescript
import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import {
  IoTDataPlaneClient,
  PublishCommand,
} from "@aws-sdk/client-iot-data-plane";
import { handler } from "./index";

const iotMock = mockClient(IoTDataPlaneClient);

beforeEach(() => iotMock.reset());

test("publishes command to device topic", async () => {
  iotMock.on(PublishCommand).resolves({});

  const result = await handler({
    thingName: "esp32-01",
    payload: { action: "reset" },
  });

  expect(result).toEqual({ success: true, topic: "devices/esp32-01/cmd" });
  expect(iotMock).toHaveReceivedCommandWith(PublishCommand, {
    topic: "devices/esp32-01/cmd",
    qos: 0,
  });
});

test("returns device_not_found when thing does not exist", async () => {
  const err = Object.assign(new Error("Not found"), {
    name: "ResourceNotFoundException",
  });
  iotMock.on(PublishCommand).rejects(err);

  const result = await handler({ thingName: "ghost", payload: {} });

  expect(result).toEqual({ error: "device_not_found", thingName: "ghost" });
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(PublishCommand).rejects(new Error("throttled"));

  const result = await handler({ thingName: "esp32-01", payload: {} });

  expect(result).toMatchObject({ error: "iot_error", message: "throttled" });
});
```

**Step 2: Run tests — verify they fail**

```bash
npx jest lib/lambda/publish-command --no-coverage
```

Expected: FAIL — `Cannot find module './index'`

**Step 3: Write minimal implementation**

Create `lib/lambda/publish-command/index.ts`:

```typescript
import {
  IoTDataPlaneClient,
  PublishCommand,
} from "@aws-sdk/client-iot-data-plane";

const client = new IoTDataPlaneClient({});

export const handler = async (event: {
  thingName: string;
  payload: object;
}) => {
  const { thingName, payload } = event;
  const topic = `devices/${thingName}/cmd`;

  try {
    await client.send(
      new PublishCommand({
        topic,
        payload: Buffer.from(JSON.stringify(payload)),
        qos: 0,
      })
    );
    return { success: true, topic };
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return { error: "device_not_found", thingName };
    }
    return { error: "iot_error", message: e.message };
  }
};
```

**Step 4: Run tests — verify they pass**

```bash
npx jest lib/lambda/publish-command --no-coverage
```

Expected: PASS — 3 tests passed.

**Step 5: Commit**

```bash
git add lib/lambda/publish-command/
git commit -m "feat: add publish-command Lambda"
```

---

## Task 5: Lambda — list-devices (TDD)

**Files:**
- Create: `lib/lambda/list-devices/index.ts`
- Create: `lib/lambda/list-devices/index.test.ts`

**Step 1: Write the failing test**

Create `lib/lambda/list-devices/index.test.ts`:

```typescript
import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import { IoTClient, ListThingsCommand } from "@aws-sdk/client-iot";
import { handler } from "./index";

const iotMock = mockClient(IoTClient);

beforeEach(() => iotMock.reset());

test("returns list of thing names", async () => {
  iotMock.on(ListThingsCommand).resolves({
    things: [
      { thingName: "esp32-01", thingArn: "arn:...", attributes: {} },
      { thingName: "esp32-02", thingArn: "arn:...", attributes: {} },
    ],
  });

  const result = await handler({});

  expect(result).toEqual({ devices: ["esp32-01", "esp32-02"] });
});

test("returns empty array when no devices registered", async () => {
  iotMock.on(ListThingsCommand).resolves({ things: [] });

  const result = await handler({});

  expect(result).toEqual({ devices: [] });
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(ListThingsCommand).rejects(new Error("service error"));

  const result = await handler({});

  expect(result).toMatchObject({ error: "iot_error" });
});
```

**Step 2: Run tests — verify they fail**

```bash
npx jest lib/lambda/list-devices --no-coverage
```

Expected: FAIL — `Cannot find module './index'`

**Step 3: Write minimal implementation**

Create `lib/lambda/list-devices/index.ts`:

```typescript
import { IoTClient, ListThingsCommand } from "@aws-sdk/client-iot";

const client = new IoTClient({});

export const handler = async (_event: object) => {
  try {
    const response = await client.send(new ListThingsCommand({}));
    const devices = (response.things ?? [])
      .map((t) => t.thingName)
      .filter((name): name is string => !!name);
    return { devices };
  } catch (e: any) {
    return { error: "iot_error", message: e.message };
  }
};
```

**Step 4: Run tests — verify they pass**

```bash
npx jest lib/lambda/list-devices --no-coverage
```

Expected: PASS — 3 tests passed.

**Step 5: Commit**

```bash
git add lib/lambda/list-devices/
git commit -m "feat: add list-devices Lambda"
```

---

## Task 6: Lambda — get-device-status (TDD)

**Files:**
- Create: `lib/lambda/get-device-status/index.ts`
- Create: `lib/lambda/get-device-status/index.test.ts`

**Note:** Connectivity status requires IoT Fleet Indexing enabled. This Lambda uses `DescribeThing` for basic metadata and signals when fleet indexing is needed.

**Step 1: Write the failing test**

Create `lib/lambda/get-device-status/index.test.ts`:

```typescript
import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import { IoTClient, DescribeThingCommand } from "@aws-sdk/client-iot";
import { handler } from "./index";

const iotMock = mockClient(IoTClient);

beforeEach(() => iotMock.reset());

test("returns thing metadata for a known device", async () => {
  iotMock.on(DescribeThingCommand).resolves({
    thingName: "esp32-01",
    thingArn: "arn:aws:iot:us-east-1:123456789012:thing/esp32-01",
    thingTypeName: undefined,
    attributes: { location: "greenhouse" },
    version: 1,
  });

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toEqual({
    thingName: "esp32-01",
    thingArn: "arn:aws:iot:us-east-1:123456789012:thing/esp32-01",
    attributes: { location: "greenhouse" },
    version: 1,
  });
});

test("returns device_not_found when thing does not exist", async () => {
  const err = Object.assign(new Error("Not found"), {
    name: "ResourceNotFoundException",
  });
  iotMock.on(DescribeThingCommand).rejects(err);

  const result = await handler({ thingName: "ghost" });

  expect(result).toEqual({ error: "device_not_found", thingName: "ghost" });
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(DescribeThingCommand).rejects(new Error("network error"));

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toMatchObject({ error: "iot_error" });
});
```

**Step 2: Run tests — verify they fail**

```bash
npx jest lib/lambda/get-device-status --no-coverage
```

Expected: FAIL — `Cannot find module './index'`

**Step 3: Write minimal implementation**

Create `lib/lambda/get-device-status/index.ts`:

```typescript
import { IoTClient, DescribeThingCommand } from "@aws-sdk/client-iot";

const client = new IoTClient({});

export const handler = async (event: { thingName: string }) => {
  const { thingName } = event;
  try {
    const response = await client.send(
      new DescribeThingCommand({ thingName })
    );
    return {
      thingName: response.thingName,
      thingArn: response.thingArn,
      attributes: response.attributes ?? {},
      version: response.version,
    };
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return { error: "device_not_found", thingName };
    }
    return { error: "iot_error", message: e.message };
  }
};
```

**Step 4: Run tests — verify they pass**

```bash
npx jest lib/lambda/get-device-status --no-coverage
```

Expected: PASS — 3 tests passed.

**Step 5: Commit**

```bash
git add lib/lambda/get-device-status/
git commit -m "feat: add get-device-status Lambda"
```

---

## Task 7: LambdaStack CDK Construct

**Files:**
- Create: `lib/stacks/lambda-stack.ts`

**Step 1: Run all tests to confirm green baseline**

```bash
npx jest --no-coverage
```

Expected: PASS — all 13 tests pass.

**Step 2: Create lambda-stack.ts**

```typescript
import * as cdk from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNode from "aws-cdk-lib/aws-lambda-nodejs";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import * as path from "path";

export interface SensorLambdas {
  getSensorReadings: lambdaNode.NodejsFunction;
  publishCommand: lambdaNode.NodejsFunction;
  listDevices: lambdaNode.NodejsFunction;
  getDeviceStatus: lambdaNode.NodejsFunction;
}

export class LambdaStack extends cdk.Stack {
  public readonly lambdas: SensorLambdas;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    const iotPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: [
        "iot:GetThingShadow",
        "iot:UpdateThingShadow",
        "iot:Publish",
        "iot:ListThings",
        "iot:DescribeThing",
      ],
      resources: ["*"],
    });

    const commonProps: Partial<lambdaNode.NodejsFunction["stack"]> = {};

    const makeFunction = (name: string, entry: string) =>
      new lambdaNode.NodejsFunction(this, name, {
        functionName: name,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda", entry, "index.ts"),
        handler: "handler",
        timeout: cdk.Duration.seconds(10),
        initialPolicy: [iotPolicy],
        bundling: {
          externalModules: [],
          minify: true,
          sourceMap: false,
        },
      });

    this.lambdas = {
      getSensorReadings: makeFunction(
        "sensors-get-sensor-readings",
        "get-sensor-readings"
      ),
      publishCommand: makeFunction("sensors-publish-command", "publish-command"),
      listDevices: makeFunction("sensors-list-devices", "list-devices"),
      getDeviceStatus: makeFunction("sensors-get-device-status", "get-device-status"),
    };

    // Outputs for reference
    Object.entries(this.lambdas).forEach(([key, fn]) => {
      new cdk.CfnOutput(this, `${key}Arn`, { value: fn.functionArn });
    });
  }
}
```

**Step 3: Verify TypeScript compiles**

```bash
npx tsc --noEmit
```

Expected: no errors.

**Step 4: Commit**

```bash
git add lib/stacks/lambda-stack.ts
git commit -m "feat: add LambdaStack CDK construct"
```

---

## Task 8: GatewayStack CDK Construct

**Files:**
- Create: `lib/stacks/gateway-stack.ts`

**Note:** AgentCore Gateway uses CloudFormation L1 constructs (`CfnGateway`, `CfnGatewayTarget`) from `aws-cdk-lib/aws-bedrockagentcore`. Tool schemas must be fully resolved JSON — no `$ref` or `$defs`.

**Step 1: Create gateway-stack.ts**

```typescript
import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import { CfnGateway, CfnGatewayTarget } from "aws-cdk-lib/aws-bedrockagentcore";
import { SensorLambdas } from "./lambda-stack";

export interface GatewayStackProps extends cdk.StackProps {
  userPoolArn: string;
  userPoolClientId: string;
  cognitoDiscoveryUrl: string;
  lambdas: SensorLambdas;
}

export class GatewayStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: GatewayStackProps) {
    super(scope, id, props);

    // IAM role that Gateway uses to invoke Lambdas
    const gatewayRole = new iam.Role(this, "GatewayRole", {
      assumedBy: new iam.ServicePrincipal("bedrock.amazonaws.com"),
      inlinePolicies: {
        InvokeLambdas: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ["lambda:InvokeFunction"],
              resources: [
                props.lambdas.getSensorReadings.functionArn,
                props.lambdas.publishCommand.functionArn,
                props.lambdas.listDevices.functionArn,
                props.lambdas.getDeviceStatus.functionArn,
              ],
            }),
          ],
        }),
      },
    });

    const gateway = new CfnGateway(this, "SensorsGateway", {
      name: "sensors-iot-gateway",
      description: "ESP32 humidity and moisture sensors exposed as MCP tools",
      roleArn: gatewayRole.roleArn,
      protocolType: "MCP",
      protocolConfiguration: {
        mcp: {
          supportedVersions: ["2025-03-26"],
          searchType: "SEMANTIC",
        },
      },
      authorizerType: "CUSTOM_JWT",
      authorizerConfiguration: {
        customJwtAuthorizer: {
          allowedClients: [props.userPoolClientId],
          discoveryUrl: props.cognitoDiscoveryUrl,
        },
      },
    });

    // Tool definitions — fully resolved JSON schema (no $ref/$defs)
    const tools: Array<{
      name: keyof SensorLambdas;
      toolName: string;
      description: string;
      schema: object;
      lambda: cdk.aws_lambda.IFunction;
    }> = [
      {
        name: "getSensorReadings",
        toolName: "get_sensor_readings",
        description: "Read current humidity and moisture values from an ESP32 device shadow",
        schema: {
          type: "object",
          properties: {
            thingName: {
              type: "string",
              description: "IoT thing name of the ESP32 device, e.g. esp32-01",
            },
          },
          required: ["thingName"],
        },
        lambda: props.lambdas.getSensorReadings,
      },
      {
        name: "publishCommand",
        toolName: "publish_command",
        description: "Send a command to an ESP32 device via MQTT topic devices/{thingName}/cmd",
        schema: {
          type: "object",
          properties: {
            thingName: {
              type: "string",
              description: "IoT thing name of the ESP32 device",
            },
            payload: {
              type: "object",
              description: "Command payload to send, e.g. { action: 'reset' }",
            },
          },
          required: ["thingName", "payload"],
        },
        lambda: props.lambdas.publishCommand,
      },
      {
        name: "listDevices",
        toolName: "list_devices",
        description: "List all ESP32 devices registered in AWS IoT Core",
        schema: {
          type: "object",
          properties: {},
        },
        lambda: props.lambdas.listDevices,
      },
      {
        name: "getDeviceStatus",
        toolName: "get_device_status",
        description: "Get metadata and registration status for a specific ESP32 device",
        schema: {
          type: "object",
          properties: {
            thingName: {
              type: "string",
              description: "IoT thing name of the ESP32 device",
            },
          },
          required: ["thingName"],
        },
        lambda: props.lambdas.getDeviceStatus,
      },
    ];

    tools.forEach(({ toolName, description, schema, lambda }) => {
      new CfnGatewayTarget(this, `Target-${toolName}`, {
        gatewayIdentifier: gateway.attrGatewayId,
        name: toolName,
        description,
        targetConfiguration: {
          lambda: {
            lambdaArn: lambda.functionArn,
            toolSchema: {
              inlinePayload: [
                {
                  name: toolName,
                  description,
                  inputSchema: schema,
                },
              ],
            },
          },
        },
      });
    });

    new cdk.CfnOutput(this, "GatewayUrl", {
      value: gateway.attrGatewayUrl,
      description: "MCP endpoint URL",
    });
    new cdk.CfnOutput(this, "GatewayId", { value: gateway.attrGatewayId });
  }
}
```

**Step 2: Verify TypeScript compiles**

```bash
npx tsc --noEmit
```

Expected: no errors. If `aws-cdk-lib/aws-bedrockagentcore` is not found, check CDK version and upgrade: `npm install aws-cdk-lib@latest`.

**Step 3: Synthesize CloudFormation to verify stacks are valid**

```bash
npx cdk synth
```

Expected: CloudFormation templates printed to stdout for all 3 stacks. No errors.

**Step 4: Commit**

```bash
git add lib/stacks/gateway-stack.ts
git commit -m "feat: add GatewayStack with AgentCore Gateway and 4 MCP targets"
```

---

## Task 9: Integration Smoke Test Script

**Files:**
- Create: `scripts/test-connection.ts`

**Step 1: Create test-connection.ts**

```typescript
#!/usr/bin/env npx ts-node
/**
 * Post-deploy smoke test.
 * Usage: GATEWAY_URL=<url> CLIENT_ID=<id> CLIENT_SECRET=<secret> COGNITO_TOKEN_URL=<url> npx ts-node scripts/test-connection.ts
 */

const GATEWAY_URL = process.env.GATEWAY_URL!;
const CLIENT_ID = process.env.CLIENT_ID!;
const CLIENT_SECRET = process.env.CLIENT_SECRET!;
const COGNITO_TOKEN_URL = process.env.COGNITO_TOKEN_URL!;

async function getToken(): Promise<string> {
  const credentials = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
  const res = await fetch(COGNITO_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: "grant_type=client_credentials&scope=sensors%2Finvoke",
  });
  if (!res.ok) throw new Error(`Token request failed: ${await res.text()}`);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

async function mcpRequest(token: string, body: object) {
  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function main() {
  console.log("1. Fetching Cognito token...");
  const token = await getToken();
  console.log("   OK — token acquired\n");

  console.log("2. Listing MCP tools on Gateway...");
  const tools = await mcpRequest(token, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {},
  });
  console.log("   Tools:", JSON.stringify(tools, null, 2), "\n");

  console.log("3. Calling list_devices...");
  const devices = await mcpRequest(token, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_devices", arguments: {} },
  });
  console.log("   Devices:", JSON.stringify(devices, null, 2), "\n");

  if (process.env.TEST_THING_NAME) {
    console.log(`4. Calling get_sensor_readings for ${process.env.TEST_THING_NAME}...`);
    const readings = await mcpRequest(token, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "get_sensor_readings",
        arguments: { thingName: process.env.TEST_THING_NAME },
      },
    });
    console.log("   Readings:", JSON.stringify(readings, null, 2));
  }
}

main().catch((e) => {
  console.error("Smoke test failed:", e);
  process.exit(1);
});
```

**Step 2: Commit**

```bash
git add scripts/test-connection.ts
git commit -m "feat: add post-deploy smoke test script"
```

---

## Task 10: Deploy

**Prerequisites:**
- AWS CLI configured (`aws configure`)
- AWS account in a supported region (us-east-1 recommended)
- CDK bootstrapped in the account/region

**Step 1: Bootstrap CDK (first time only)**

```bash
npx cdk bootstrap
```

Expected: `Environment aws://ACCOUNT/REGION bootstrapped.`

**Step 2: Deploy all stacks**

```bash
npx cdk deploy --all
```

Expected: All 3 stacks deploy successfully. Note the outputs:
- `SensorsAuthStack.UserPoolId`
- `SensorsAuthStack.UserPoolClientId`
- `SensorsAuthStack.CognitoDomain`
- `SensorsGatewayStack.GatewayUrl`

**Step 3: Run smoke test**

Retrieve the client secret from Cognito console (App clients → Show client secret), then:

```bash
GATEWAY_URL=<GatewayUrl output> \
CLIENT_ID=<UserPoolClientId output> \
CLIENT_SECRET=<from console> \
COGNITO_TOKEN_URL=<CognitoDomain output>/oauth2/token \
TEST_THING_NAME=esp32-01 \
npx ts-node scripts/test-connection.ts
```

Expected: Token acquired, tools listed, devices returned, sensor readings returned (or `device_not_found` if thing not yet registered).

**Step 4: Commit**

```bash
git add .
git commit -m "chore: post-deploy verification complete"
```
