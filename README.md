# aws-mcpify-sensors

Expose physical sensors to an AI agent. An ESP32 reads humidity and moisture data and publishes it to AWS IoT Core. Four Lambda functions wrap those IoT operations and are registered as MCP tools on an AgentCore Gateway — so any MCP-compatible agent can ask *"what's the humidity in the greenhouse?"* or *"reset device esp32-01"* and get a real answer.

```
ESP32 ──MQTT/TLS──▶ AWS IoT Core ──▶ Device Shadow
                                           │
                    Lambda (×4) ◀──────────┘
                         │
                    AgentCore Gateway  (MCP over HTTPS)
                         │
                    AI Agent  ◀──── Cognito JWT auth
```

## MCP Tools

| Tool | What it does |
|------|-------------|
| `get_sensor_readings` | Returns live humidity + moisture from the device shadow |
| `publish_command` | Sends a JSON payload to `devices/{thingName}/cmd` via MQTT |
| `list_devices` | Lists all registered IoT things |
| `get_device_status` | Returns metadata and registration info for a specific device |

## Hardware

- **ESP32** (any variant with WiFi)
- **DHT22** humidity/temperature sensor → GPIO 4
- **Capacitive moisture sensor** (analog) → GPIO 34

## Stack Layout

Four CDK stacks, deployed in order:

```
IotStack      — IoT Thing, Policy, TLS certificate → Secrets Manager
AuthStack     — Cognito User Pool, client_credentials flow (sensors/invoke scope)
LambdaStack   — NodejsFunction × 4, bundled with esbuild
GatewayStack  — AgentCore CfnGateway + 4 CfnGatewayTarget (MCP tools)
```

```
aws-mcpify-sensors/
├── bin/app.ts                           # stack wiring
├── lib/
│   ├── stacks/
│   │   ├── iot-stack.ts                 # Thing + cert provisioner
│   │   ├── auth-stack.ts                # Cognito
│   │   ├── lambda-stack.ts              # NodejsFunction constructs
│   │   └── gateway-stack.ts             # AgentCore MCP Gateway
│   └── lambda/
│       ├── get-sensor-readings/         # reads device shadow
│       ├── publish-command/             # publishes MQTT command
│       ├── list-devices/                # lists IoT things
│       ├── get-device-status/           # describes a thing
│       └── iot-cert-provisioner/        # Custom Resource: creates X.509 cert
├── firmware/main.ino                    # ESP32 Arduino sketch
├── scripts/test-connection.ts           # post-deploy smoke test
└── .github/workflows/deploy.yml        # CI: test → cdk deploy
```

## Quick Start

**Prerequisites:** AWS CLI configured, Node.js 20+, CDK bootstrapped in your account.

```bash
# 1. Install and deploy
npm install
npx cdk deploy --all

# 2. Get the certificate for your ESP32
aws secretsmanager get-secret-value \
  --secret-id iot/esp32-01/cert \
  --query SecretString --output text | jq .

# 3. Paste credentials into firmware/main.ino, add WiFi + endpoint, flash to ESP32

# 4. Smoke test the MCP endpoint
GATEWAY_URL=<GatewayUrl> \
CLIENT_ID=<UserPoolClientId> \
CLIENT_SECRET=<from Cognito console> \
COGNITO_TOKEN_URL=<CognitoDomain>/oauth2/token \
TEST_THING_NAME=esp32-01 \
npx ts-node scripts/test-connection.ts
```

See [docs/HOW_TO_INTEGRATE.md](docs/HOW_TO_INTEGRATE.md) for the full step-by-step walkthrough, and [docs/consuming-the-gateway.md](docs/consuming-the-gateway.md) for how to connect Claude Desktop, Claude Code, the Anthropic SDK, or the OpenAI SDK.

## Usage

Once deployed, talk to your sensors:

```bash
# Anthropic SDK agent — natural language over MCP
GATEWAY_URL=<url> CLIENT_ID=<id> CLIENT_SECRET=<secret> \
COGNITO_TOKEN_URL=<domain>/oauth2/token \
ANTHROPIC_API_KEY=<key> \
npx ts-node scripts/agent.ts "What is the humidity on esp32-01?"
```

Or connect Claude Desktop / Claude Code directly via the stdio proxy in `scripts/mcp-proxy.ts`.

See [docs/consuming-the-gateway.md](docs/consuming-the-gateway.md) for Claude Desktop config, Claude Code MCP config, OpenAI SDK, LangChain, and raw HTTP examples.

## Development

```bash
npm test              # run all 13 unit tests (aws-sdk-client-mock)
npx tsc --noEmit      # type-check
npx cdk synth         # render CloudFormation (requires local esbuild)
```

Tests use `aws-sdk-client-mock` — no AWS credentials needed to run them.

## CI/CD

Pushing to `main` triggers `.github/workflows/deploy.yml`:

1. Runs the test suite — deploy is blocked if any test fails
2. Assumes an IAM role via OIDC (no stored AWS keys)
3. Runs `cdk deploy --all`

See [docs/github-oidc-setup.md](docs/github-oidc-setup.md) to set up the OIDC role and GitHub secrets.

## How Certificate Provisioning Works

AWS IoT certificates contain private key material that CloudFormation cannot return directly. On first `cdk deploy`, a Custom Resource Lambda calls `CreateKeysAndCertificate`, attaches the policy and thing, and stores the cert + private key in Secrets Manager. On `cdk destroy`, it detaches everything and deletes the cert. You never need to manage certificates manually.

## Teardown

```bash
npx cdk destroy --all
```

Deactivates and deletes the IoT certificate, removes the Secrets Manager secret, and tears down all stacks.
