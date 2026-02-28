# How to Integrate ESP32 with AWS IoT Core and Test Everything

## Prerequisites

- AWS CLI installed and configured (`aws configure`)
- Node.js 20+, npm
- CDK bootstrapped in your target account/region (run once: `npx cdk bootstrap`)
- Arduino IDE or PlatformIO
- ESP32 board with:
  - DHT22 humidity sensor → GPIO 4
  - Capacitive moisture sensor → GPIO 34 (ADC1)

---

## Step 1: Deploy the AWS Infrastructure

```bash
npm install
npx cdk deploy --all
```

This creates four stacks:
| Stack | What it provisions |
|-------|--------------------|
| `SensorsIotStack` | IoT Thing `esp32-01`, IoT Policy, TLS certificate → Secrets Manager |
| `SensorsAuthStack` | Cognito User Pool with `client_credentials` flow |
| `SensorsLambdaStack` | 4 Lambda functions wrapping IoT Core |
| `SensorsGatewayStack` | AgentCore MCP Gateway with 4 tools |

Note the outputs — you'll need them later:
- `SensorsIotStack.IotEndpointOutput` — your IoT MQTT endpoint
- `SensorsIotStack.ThingName` — `esp32-01`
- `SensorsAuthStack.CognitoDomain` — token URL base
- `SensorsAuthStack.UserPoolClientId`
- `SensorsGatewayStack.GatewayUrl`

---

## Step 2: Retrieve the ESP32 Certificate

The CDK deployment automatically creates an X.509 certificate and stores it in Secrets Manager.

```bash
aws secretsmanager get-secret-value \
  --secret-id iot/esp32-01/cert \
  --query SecretString --output text | jq .
```

You'll get back:
```json
{
  "certificatePem": "-----BEGIN CERTIFICATE-----\n...",
  "privateKey": "-----BEGIN RSA PRIVATE KEY-----\n...",
  "certificateArn": "arn:aws:iot:...",
  "certificateId": "abc123..."
}
```

Also download the Amazon Root CA (do this once):
```bash
curl -o AmazonRootCA1.pem https://www.amazontrust.com/repository/AmazonRootCA1.pem
```

---

## Step 3: Flash the ESP32 Firmware

### Install libraries

In Arduino IDE (or add to `platformio.ini`):
- `PubSubClient` by Nick O'Leary
- `ArduinoJson` by Benoit Blanchon
- `DHT sensor library` by Adafruit (+ Adafruit Unified Sensor)

### Configure `firmware/main.ino`

Open `firmware/main.ino` and fill in the four placeholders:

```cpp
const char* WIFI_SSID     = "YourNetworkName";
const char* WIFI_PASS     = "YourPassword";
const char* AWS_ENDPOINT  = "abc123-ats.iot.us-east-1.amazonaws.com"; // from stack output
const char* THING_NAME    = "esp32-01";
```

Then paste the certificate values:

```cpp
const char* AWS_CERT_CA = R"EOF(
-----BEGIN CERTIFICATE-----
<paste AmazonRootCA1.pem contents here>
-----END CERTIFICATE-----)EOF";

const char* AWS_CERT_CRT = R"EOF(
-----BEGIN CERTIFICATE-----
<paste certificatePem value here>
-----END CERTIFICATE-----)EOF";

const char* AWS_CERT_PRIVATE = R"EOF(
-----BEGIN RSA PRIVATE KEY-----
<paste privateKey value here>
-----END RSA PRIVATE KEY-----)EOF";
```

### Upload

Select your ESP32 board in Arduino IDE, then click **Upload**. Open the Serial Monitor at 115200 baud and confirm you see:

```
Connecting to WiFi: YourNetworkName
WiFi connected: 192.168.1.x
Connecting to AWS IoT: abc123-ats.iot.us-east-1.amazonaws.com
Connected to AWS IoT Core
Subscribed to: devices/esp32-01/cmd
```

---

## Step 4: Verify Sensor Data Reaches AWS

### Option A — AWS IoT Console

1. Open [AWS IoT Core console](https://console.aws.amazon.com/iot/)
2. Go to **Test → MQTT test client**
3. Subscribe to: `$aws/things/esp32-01/shadow/update/accepted`
4. Wait up to 30 seconds

You should receive:
```json
{
  "state": {
    "reported": {
      "humidity": 62.3,
      "moisture": 41,
      "timestamp": 1234
    }
  }
}
```

### Option B — AWS CLI

```bash
aws iot-data get-thing-shadow \
  --thing-name esp32-01 \
  --output text \
  --query payload \
  | base64 --decode | jq .state.reported
```

---

## Step 5: Get a Cognito Token

Retrieve your client secret from the console:
- AWS Console → Cognito → User Pools → sensors-user-pool → App clients → Show client secret

Or via CLI:
```bash
aws cognito-idp describe-user-pool-client \
  --user-pool-id <UserPoolId from stack output> \
  --client-id <UserPoolClientId from stack output> \
  --query UserPoolClient.ClientSecret --output text
```

Then get a token:
```bash
CLIENT_ID="<UserPoolClientId>"
CLIENT_SECRET="<from above>"
COGNITO_DOMAIN="<CognitoDomain from stack output>"  # e.g. https://sensors-123456789012.auth.us-east-1.amazoncognito.com

TOKEN=$(curl -s -X POST "${COGNITO_DOMAIN}/oauth2/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -u "${CLIENT_ID}:${CLIENT_SECRET}" \
  -d "grant_type=client_credentials&scope=sensors/invoke" \
  | jq -r .access_token)

echo $TOKEN
```

---

## Step 6: Run the Full Smoke Test

```bash
GATEWAY_URL="<GatewayUrl from stack output>" \
CLIENT_ID="<UserPoolClientId>" \
CLIENT_SECRET="<from Cognito console>" \
COGNITO_TOKEN_URL="${COGNITO_DOMAIN}/oauth2/token" \
TEST_THING_NAME="esp32-01" \
npx ts-node scripts/test-connection.ts
```

Expected output:
```
1. Fetching Cognito token...
   OK — token acquired

2. Listing MCP tools on Gateway...
   Tools: {
     "result": {
       "tools": [
         { "name": "get_sensor_readings", ... },
         { "name": "publish_command", ... },
         { "name": "list_devices", ... },
         { "name": "get_device_status", ... }
       ]
     }
   }

3. Calling list_devices...
   Devices: { "result": { "content": [{ "devices": ["esp32-01"] }] } }

4. Calling get_sensor_readings for esp32-01...
   Readings: { "result": { "content": [{ "humidity": 62.3, "moisture": 41, "timestamp": 1234 }] } }
```

---

## Step 7: Send a Command to the Device

You can also push a command to the ESP32 via the MCP tool or directly via MQTT:

**Via MQTT (CLI):**
```bash
aws iot-data publish \
  --topic "devices/esp32-01/cmd" \
  --payload '{"action":"reset"}' \
  --qos 0
```

**Via MCP tool call:**
```bash
curl -s -X POST "$GATEWAY_URL" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "publish_command",
      "arguments": { "thingName": "esp32-01", "payload": { "action": "reset" } }
    }
  }' | jq .
```

The ESP32 will receive the payload on `devices/esp32-01/cmd` and restart.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| Serial shows `MQTT connect failed, rc=-2` | Wrong endpoint or cert | Double-check `AWS_ENDPOINT` and certificate contents |
| Serial shows `MQTT connect failed, rc=-4` | Certificate not attached to thing/policy | Redeploy `IotStack` to re-run cert provisioner |
| Shadow not updating | DHT wiring issue | Check `isnan(humidity)` in Serial monitor |
| Smoke test: `401 Unauthorized` | Token expired or wrong scope | Re-request token; verify `sensors/invoke` scope |
| `cdk deploy` fails on cert provisioner | Lambda timeout | Increase `timeout` in `iot-stack.ts` |

---

## Cleanup

To tear down all AWS resources:
```bash
npx cdk destroy --all
```

This automatically deactivates and deletes the IoT certificate, removes the Secrets Manager secret, and deletes all stacks.
