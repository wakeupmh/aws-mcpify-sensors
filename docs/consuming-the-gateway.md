# Consuming the MCP Gateway

The AgentCore Gateway speaks MCP over HTTPS with Cognito JWT auth. Any MCP-compatible client can connect. Here are four ways to do it.

---

## Prerequisites — get your credentials

After `cdk deploy --all` you need four values. Run this to collect them all at once:

```bash
# Stack outputs
npx cdk --outputs-file outputs.json deploy --all
cat outputs.json
```

Or query individually:
```bash
GATEWAY_URL=$(aws cloudformation describe-stacks --stack-name SensorsGatewayStack \
  --query "Stacks[0].Outputs[?OutputKey=='GatewayUrl'].OutputValue" --output text)

CLIENT_ID=$(aws cloudformation describe-stacks --stack-name SensorsAuthStack \
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolClientId'].OutputValue" --output text)

COGNITO_DOMAIN=$(aws cloudformation describe-stacks --stack-name SensorsAuthStack \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoDomain'].OutputValue" --output text)

# Client secret is not in outputs — fetch it:
CLIENT_SECRET=$(aws cognito-idp describe-user-pool-client \
  --user-pool-id $(aws cloudformation describe-stacks --stack-name SensorsAuthStack \
    --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text) \
  --client-id $CLIENT_ID \
  --query UserPoolClient.ClientSecret --output text)
```

---

## Option 1 — Standalone agent (Anthropic SDK)

The included `scripts/agent.ts` runs a full agentic loop: discovers tools from the gateway, passes them to Claude, and executes any tool calls Claude makes — all automatically.

```bash
GATEWAY_URL="$GATEWAY_URL" \
CLIENT_ID="$CLIENT_ID" \
CLIENT_SECRET="$CLIENT_SECRET" \
COGNITO_TOKEN_URL="$COGNITO_DOMAIN/oauth2/token" \
ANTHROPIC_API_KEY="your-api-key" \
npx ts-node scripts/agent.ts "What is the current humidity on esp32-01?"
```

Example session:
```
User: What is the current humidity on esp32-01?

[calling get_sensor_readings({"thingName":"esp32-01"})]
[result: {"humidity":62.3,"moisture":41,"timestamp":1234567}]

The current humidity on esp32-01 is 62.3% and the soil moisture is 41%.
```

Pass any question as arguments:
```bash
# Ask about all devices
npx ts-node scripts/agent.ts "List all my devices and summarise their readings"

# Send a command
npx ts-node scripts/agent.ts "Reset esp32-01"

# Multi-step reasoning
npx ts-node scripts/agent.ts "Is the soil on esp32-01 too dry? The threshold is 30%."
```

The agent automatically refreshes the Cognito token before it expires (no manual token management needed).

---

## Option 2 — Claude Desktop

Claude Desktop supports stdio MCP servers. The included `scripts/mcp-proxy.ts` acts as a local bridge: it reads MCP JSON-RPC from stdin, obtains a fresh Cognito token, and forwards the call to the gateway.

**Step 1 — Add to Claude Desktop config**

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "sensors": {
      "command": "npx",
      "args": [
        "ts-node",
        "/absolute/path/to/aws-mcpify-sensors/scripts/mcp-proxy.ts"
      ],
      "env": {
        "GATEWAY_URL": "<your GatewayUrl>",
        "CLIENT_ID": "<your UserPoolClientId>",
        "CLIENT_SECRET": "<your client secret>",
        "COGNITO_TOKEN_URL": "<your CognitoDomain>/oauth2/token"
      }
    }
  }
}
```

**Step 2 — Restart Claude Desktop**

The `sensors` server will appear in the tool picker. You can now ask Claude things like:

> *"What's the moisture level on my ESP32?"*
> *"Are any of my sensors offline?"*
> *"Reset esp32-01"*

---

## Option 3 — Claude Code

Claude Code supports HTTP MCP servers natively. Add the server to your project's `.claude/mcp.json`:

```json
{
  "mcpServers": {
    "sensors": {
      "type": "http",
      "url": "<your GatewayUrl>",
      "headers": {
        "Authorization": "Bearer <static-token>"
      }
    }
  }
}
```

**Getting a static token** (valid for 1 hour by default):
```bash
TOKEN=$(curl -s -X POST "$COGNITO_DOMAIN/oauth2/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d "grant_type=client_credentials&scope=sensors/invoke" \
  | jq -r .access_token)

echo $TOKEN
```

For long-running sessions, use the stdio proxy instead (it refreshes the token automatically):

```json
{
  "mcpServers": {
    "sensors": {
      "type": "stdio",
      "command": "npx",
      "args": ["ts-node", "scripts/mcp-proxy.ts"],
      "env": {
        "GATEWAY_URL": "<your GatewayUrl>",
        "CLIENT_ID": "<your UserPoolClientId>",
        "CLIENT_SECRET": "<your client secret>",
        "COGNITO_TOKEN_URL": "<your CognitoDomain>/oauth2/token"
      }
    }
  }
}
```

---

## Option 4 — Any other LLM or agent framework

The gateway is plain MCP over HTTPS (JSON-RPC 2.0). Any framework that supports HTTP MCP or can make HTTP calls can use it.

### Raw HTTP (curl)

```bash
# Get a token
TOKEN=$(curl -s -X POST "$COGNITO_DOMAIN/oauth2/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d "grant_type=client_credentials&scope=sensors/invoke" \
  | jq -r .access_token)

# List available tools
curl -s -X POST "$GATEWAY_URL" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | jq .

# Call a tool
curl -s -X POST "$GATEWAY_URL" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "get_sensor_readings",
      "arguments": { "thingName": "esp32-01" }
    }
  }' | jq .
```

### OpenAI SDK (Python)

```python
import os, json, base64
import requests
from openai import OpenAI

GATEWAY_URL = os.environ["GATEWAY_URL"]
CLIENT_ID = os.environ["CLIENT_ID"]
CLIENT_SECRET = os.environ["CLIENT_SECRET"]
COGNITO_TOKEN_URL = os.environ["COGNITO_TOKEN_URL"]

def get_token():
    creds = base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()
    r = requests.post(COGNITO_TOKEN_URL, headers={
        "Content-Type": "application/x-www-form-urlencoded",
        "Authorization": f"Basic {creds}",
    }, data="grant_type=client_credentials&scope=sensors/invoke")
    return r.json()["access_token"]

def mcp_call(method, params={}):
    token = get_token()
    r = requests.post(GATEWAY_URL, json={
        "jsonrpc": "2.0", "id": 1, "method": method, "params": params
    }, headers={"Authorization": f"Bearer {token}"})
    return r.json()["result"]

# Discover tools and convert MCP → OpenAI format
mcp_tools = mcp_call("tools/list")["tools"]
openai_tools = [{
    "type": "function",
    "function": {
        "name": t["name"],
        "description": t["description"],
        "parameters": t["inputSchema"],
    }
} for t in mcp_tools]

# Agent loop
client = OpenAI()
messages = [{"role": "user", "content": "What's the humidity on esp32-01?"}]

while True:
    resp = client.chat.completions.create(
        model="gpt-4o", tools=openai_tools, messages=messages
    )
    msg = resp.choices[0].message
    messages.append(msg)

    if resp.choices[0].finish_reason == "stop":
        print(msg.content)
        break

    if resp.choices[0].finish_reason == "tool_calls":
        for call in msg.tool_calls:
            result = mcp_call("tools/call", {
                "name": call.function.name,
                "arguments": json.loads(call.function.arguments),
            })
            messages.append({
                "role": "tool",
                "tool_call_id": call.id,
                "content": json.dumps(result),
            })
```

### LangChain (Python)

```python
import os, json, base64, requests
from langchain.tools import StructuredTool
from langchain_anthropic import ChatAnthropic
from langchain.agents import AgentExecutor, create_tool_calling_agent
from langchain_core.prompts import ChatPromptTemplate

GATEWAY_URL = os.environ["GATEWAY_URL"]

def get_token():
    # ... (same as above)
    pass

def make_mcp_tool(tool_def: dict) -> StructuredTool:
    def call_tool(**kwargs):
        token = get_token()
        r = requests.post(GATEWAY_URL, json={
            "jsonrpc": "2.0", "id": 1,
            "method": "tools/call",
            "params": {"name": tool_def["name"], "arguments": kwargs},
        }, headers={"Authorization": f"Bearer {token}"})
        return json.dumps(r.json()["result"])

    return StructuredTool.from_function(
        func=call_tool,
        name=tool_def["name"],
        description=tool_def["description"],
        args_schema=build_pydantic_model(tool_def["inputSchema"]),  # use jsonschema-pydantic
    )
```

---

## Tool Reference

| Tool | Required args | Returns |
|------|--------------|---------|
| `get_sensor_readings` | `thingName: string` | `{ humidity: number, moisture: number, timestamp: number }` |
| `publish_command` | `thingName: string`, `payload: object` | `{ success: true, topic: string }` |
| `list_devices` | _(none)_ | `{ devices: string[] }` |
| `get_device_status` | `thingName: string` | `{ thingName, thingArn, attributes, version }` |

Error responses follow the same shape: `{ error: string, thingName?: string, message?: string }`.
