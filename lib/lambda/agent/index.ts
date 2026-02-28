import { Agent, tool } from "@strands-agents/sdk";
// Workaround: SDK is ESM-only; "@strands-agents/sdk/bedrock" subpath export
// doesn't resolve under TypeScript's "node" moduleResolution.
// TODO: revert to "@strands-agents/sdk/bedrock" when migrating to ESM.
import { BedrockModel } from "@strands-agents/sdk/dist/src/models/bedrock";
import {
  CognitoIdentityProviderClient,
  DescribeUserPoolClientCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { z } from "zod";

const cognito = new CognitoIdentityProviderClient({});

// ── Client secret (cached across warm invocations) ────────────────────────────

let clientSecret: string | null = null;

async function getClientSecret(): Promise<string> {
  if (clientSecret) return clientSecret;
  const res = await cognito.send(
    new DescribeUserPoolClientCommand({
      UserPoolId: process.env.USER_POOL_ID!,
      ClientId: process.env.CLIENT_ID!,
    })
  );
  const secret = res.UserPoolClient?.ClientSecret ?? "";
  clientSecret = secret;
  return secret;
}

// ── Auth ──────────────────────────────────────────────────────────────────────

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.value;
  }
  const secret = await getClientSecret();
  const credentials = Buffer.from(
    `${process.env.CLIENT_ID}:${secret}`
  ).toString("base64");
  const res = await fetch(process.env.COGNITO_TOKEN_URL!, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: "grant_type=client_credentials&scope=sensors%2Finvoke",
  });
  if (!res.ok) throw new Error(`Token error: ${await res.text()}`);
  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  cachedToken = {
    value: data.access_token,
    expiresAt: now + data.expires_in * 1000,
  };
  return cachedToken.value;
}

// ── MCP calls ─────────────────────────────────────────────────────────────────

let rpcId = 0;

async function gatewayCall(toolName: string, args: object): Promise<string> {
  const token = await getToken();
  const res = await fetch(process.env.GATEWAY_URL!, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++rpcId,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
  if (!res.ok)
    throw new Error(`Gateway ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { result?: any; error?: any };
  if (body.error) throw new Error(JSON.stringify(body.error));
  const content = body.result?.content;
  if (Array.isArray(content)) {
    return content
      .map((c: { type: string; text?: string }) => c.text ?? JSON.stringify(c))
      .join("\n");
  }
  return JSON.stringify(body.result);
}

// ── Strands tools ─────────────────────────────────────────────────────────────

const tools = [
  tool({
    name: "get_sensor_readings",
    description:
      "Read current humidity (%) and soil moisture (%) from an ESP32 device shadow.",
    inputSchema: z.object({
      thingName: z.string().describe("IoT thing name, e.g. esp32-01"),
    }),
    callback: async ({ thingName }) =>
      gatewayCall("get_sensor_readings", { thingName }),
  }),
  tool({
    name: "publish_command",
    description:
      "Send a command to an ESP32 via MQTT. Currently only { action: 'reset' } is supported (restarts the device). Other payloads are delivered but silently ignored by the firmware.",
    inputSchema: z.object({
      thingName: z.string(),
      payload: z.record(z.string(), z.unknown()).describe("Command payload JSON"),
    }),
    callback: async ({ thingName, payload }) =>
      gatewayCall("publish_command", { thingName, payload }),
  }),
  tool({
    name: "list_devices",
    description: "List all ESP32 devices registered in AWS IoT Core.",
    inputSchema: z.object({}),
    callback: async () => gatewayCall("list_devices", {}),
  }),
  tool({
    name: "get_device_status",
    description: "Get registration metadata for a specific ESP32 device.",
    inputSchema: z.object({
      thingName: z.string(),
    }),
    callback: async ({ thingName }) =>
      gatewayCall("get_device_status", { thingName }),
  }),
];

// ── Lambda handler ────────────────────────────────────────────────────────────

export const handler = async (event: {
  message: string;
}): Promise<{ response: string }> => {
  const agent = new Agent({
    model: new BedrockModel({
      modelId: process.env.BEDROCK_MODEL_ID ?? "us.amazon.nova-lite-v1:0",
    }),
    tools,
    systemPrompt:
      "You are a sensor monitoring assistant for a greenhouse. You have access to ESP32 IoT " +
      "devices that measure humidity and soil moisture. Use the available tools to answer " +
      "questions. Always include units and highlight readings outside normal ranges " +
      "(humidity 40–70%, moisture 30–70%).",
  });

  const response = await agent.invoke(event.message);
  return { response: String(response) };
};
