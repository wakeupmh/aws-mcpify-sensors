# IoT Core MCP Gateway — Design

**Date:** 2026-02-28
**Status:** Approved

## Overview

Expose AWS IoT Core as an MCP server via AgentCore Gateway, enabling an AI agent to read sensor data and control ESP32 devices (humidity + moisture sensors) using natural language.

## Architecture

Three CDK stacks (TypeScript), deployed in dependency order:

```
AuthStack
  └─ Cognito User Pool + App Client
       └─ issues JWT tokens for Gateway auth

LambdaStack
  └─ 4 Lambda functions (TypeScript, bundled with esbuild)
       get-sensor-readings, publish-command, list-devices, get-device-status

GatewayStack  (depends on AuthStack + LambdaStack)
  └─ AgentCore Gateway (MCP, SEMANTIC search, CUSTOM_JWT auth)
       └─ 4 Gateway Targets → one per Lambda
```

## Project Layout

```
aws-mcpify-sensors/
├── bin/app.ts
├── lib/
│   ├── stacks/
│   │   ├── auth-stack.ts
│   │   ├── lambda-stack.ts
│   │   └── gateway-stack.ts
│   └── lambda/
│       ├── get-sensor-readings/
│       │   ├── index.ts
│       │   └── index.test.ts
│       ├── publish-command/
│       │   ├── index.ts
│       │   └── index.test.ts
│       ├── list-devices/
│       │   ├── index.ts
│       │   └── index.test.ts
│       └── get-device-status/
│           ├── index.ts
│           └── index.test.ts
├── scripts/
│   └── test-connection.ts
├── cdk.json
└── package.json
```

## Lambda Tools

| Lambda | MCP Tool Name | Purpose |
|--------|--------------|---------|
| `get-sensor-readings` | `get_sensor_readings` | Read humidity + moisture from device shadow |
| `publish-command` | `publish_command` | Send a command to ESP32 via MQTT topic |
| `list-devices` | `list_devices` | List all registered ESP32s in the fleet |
| `get-device-status` | `get_device_status` | Check if a device is online/connected |

## Data Flow

```
AI Agent
  │  POST gateway_url  +  Bearer JWT
  ▼
AgentCore Gateway
  │  validates JWT against Cognito discovery URL
  │  routes tool call by name
  ▼
Lambda
  │  calls IoT Data Plane / IoT Core SDK
  ▼
IoT Core Device Shadow / MQTT / Fleet Index
  ▼
Lambda → Gateway → Agent
```

### Device Shadow Structure (ESP32 reported state)

```json
{
  "state": {
    "reported": {
      "humidity": 62.3,
      "moisture": 41.7,
      "timestamp": 1709123456
    }
  }
}
```

### Command Topic

`devices/{thingName}/cmd` — ESP32 subscribes and acts on JSON payload.

## Error Handling

All Lambdas return structured errors:

```typescript
{ error: "device_not_found", thingName }
{ error: "iot_error", message: "..." }
```

| Lambda | Handled errors |
|--------|---------------|
| `get-sensor-readings` | Thing not found, shadow not initialized |
| `publish-command` | Thing not found, invalid topic |
| `list-devices` | Empty fleet (returns `[]`) |
| `get-device-status` | Thing not found, connectivity index not enabled |

- No retries inside Lambda — fail fast, let agent decide
- Lambda timeout: 10s

## IAM

**Gateway role:** `lambda:InvokeFunction` on `iot-*` functions

**Lambda execution role:**
```
iot:GetThingShadow
iot:UpdateThingShadow
iot:Publish
iot:ListThings
iot:DescribeThing
iot:SearchIndex
```

## Testing

**Unit tests** (Jest, mocked SDK)
- Each Lambda: happy path + each error case
- `lambda/{name}/index.test.ts`

**Integration smoke test** (manual, post-deploy)
- `scripts/test-connection.ts`
- Gets Cognito token → lists Gateway tools → calls `get-sensor-readings`

## Constraints

- AgentCore Gateway available in: us-east-1, us-east-2, us-west-2, eu-west-1, eu-central-1, ap-northeast-1, ap-southeast-1, ap-southeast-2, ap-south-1
- Tool schemas must use fully resolved JSON (no `$ref` / `$defs`)
- MCP is request/response — no streaming MQTT; agent reads current shadow state
