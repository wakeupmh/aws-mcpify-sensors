#!/usr/bin/env npx ts-node
export {};
/**
 * Sensor agent — natural language interface to the ESP32 MCP gateway.
 * Powered by Strands Agents SDK + Amazon Nova Lite on Bedrock.
 *
 * Usage:
 *   GATEWAY_URL=<url> \
 *   CLIENT_ID=<id> \
 *   USER_POOL_ID=<pool-id> \
 *   COGNITO_TOKEN_URL=<domain>/oauth2/token \
 *   npx ts-node scripts/agent.ts "What's the current humidity on esp32-01?"
 *
 * The client secret is fetched securely via Cognito DescribeUserPoolClient
 * (requires cognito-idp:DescribeUserPoolClient permission).
 * Uses AWS credentials from the environment (env vars, ~/.aws/credentials, or IAM role).
 * Set AWS_REGION if not us-east-1.
 */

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

// ── Config ──────────────────────────────────────────────────────────────────

const GATEWAY_URL = requireEnv("GATEWAY_URL");
const CLIENT_ID = requireEnv("CLIENT_ID");
const USER_POOL_ID = requireEnv("USER_POOL_ID");
const COGNITO_TOKEN_URL = requireEnv("COGNITO_TOKEN_URL");

// Nova Lite — fast and cost-efficient; override with BEDROCK_MODEL_ID env var
const MODEL_ID =
  process.env.BEDROCK_MODEL_ID ?? "us.amazon.nova-lite-v1:0";

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return val;
}

// ── Client secret (fetched once from Cognito, cached) ────────────────────────

const cognito = new CognitoIdentityProviderClient({});
let clientSecret: string | null = null;

async function getClientSecret(): Promise<string> {
  if (clientSecret) return clientSecret;
  const res = await cognito.send(
    new DescribeUserPoolClientCommand({
      UserPoolId: USER_POOL_ID,
      ClientId: CLIENT_ID,
    })
  );
  const secret = res.UserPoolClient?.ClientSecret ?? "";
  clientSecret = secret;
  return secret;
}

// ── Auth ─────────────────────────────────────────────────────────────────────

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.value;
  }
  const secret = await getClientSecret();
  const credentials = Buffer.from(`${CLIENT_ID}:${secret}`).toString(
    "base64"
  );
  const res = await fetch(COGNITO_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: "grant_type=client_credentials&scope=sensors%2Finvoke",
  });
  if (!res.ok) throw new Error(`Token request failed: ${await res.text()}`);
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

// ── MCP gateway calls ─────────────────────────────────────────────────────────

let rpcId = 0;

async function gatewayCall(toolName: string, args: object): Promise<string> {
  const token = await getToken();
  const res = await fetch(GATEWAY_URL, {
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
    throw new Error(`Gateway error ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { result?: any; error?: any };
  if (body.error) throw new Error(`MCP error: ${JSON.stringify(body.error)}`);
  const content = body.result?.content;
  if (Array.isArray(content)) {
    return content
      .map((c: { type: string; text?: string }) => c.text ?? JSON.stringify(c))
      .join("\n");
  }
  return JSON.stringify(body.result);
}

// ── Strands tools ─────────────────────────────────────────────────────────────

const getSensorReadings = tool({
  name: "get_sensor_readings",
  description:
    "Read current humidity (%) and soil moisture (%) from an ESP32 device shadow.",
  inputSchema: z.object({
    thingName: z
      .string()
      .describe("IoT thing name of the ESP32 device, e.g. esp32-01"),
  }),
  callback: async ({ thingName }) =>
    gatewayCall("get_sensor_readings", { thingName }),
});

const publishCommand = tool({
  name: "publish_command",
  description:
    "Send a command to an ESP32 via MQTT. Currently only { action: 'reset' } is supported (restarts the device). Other payloads are delivered but silently ignored by the firmware.",
  inputSchema: z.object({
    thingName: z.string().describe("IoT thing name of the ESP32 device"),
    payload: z.record(z.string(), z.unknown()).describe("Command payload JSON object"),
  }),
  callback: async ({ thingName, payload }) =>
    gatewayCall("publish_command", { thingName, payload }),
});

const listDevices = tool({
  name: "list_devices",
  description: "List all ESP32 devices registered in AWS IoT Core.",
  inputSchema: z.object({}),
  callback: async () => gatewayCall("list_devices", {}),
});

const getDeviceStatus = tool({
  name: "get_device_status",
  description:
    "Get registration metadata for a specific ESP32 device (ARN, attributes, version).",
  inputSchema: z.object({
    thingName: z.string().describe("IoT thing name of the ESP32 device"),
  }),
  callback: async ({ thingName }) =>
    gatewayCall("get_device_status", { thingName }),
});

// ── Agent ─────────────────────────────────────────────────────────────────────

const agent = new Agent({
  model: new BedrockModel({ modelId: MODEL_ID }),
  tools: [getSensorReadings, publishCommand, listDevices, getDeviceStatus],
  systemPrompt:
    "You are a sensor monitoring assistant for a greenhouse. You have access to ESP32 IoT " +
    "devices that measure humidity and soil moisture. Use the available tools to answer " +
    "questions about sensor readings and device status. Always include units in your answers " +
    "and highlight if readings are outside normal ranges (humidity 40–70%, moisture 30–70%).",
});

// ── Entry point ───────────────────────────────────────────────────────────────

const userMessage =
  process.argv.slice(2).join(" ") ||
  "List all devices and show me their current sensor readings.";

console.log(`\nUser: ${userMessage}\n`);
agent
  .invoke(userMessage)
  .then((result) => {
    console.log(`\nAgent: ${result}\n`);
  })
  .catch((e: Error) => {
    console.error("Agent error:", e.message);
    process.exit(1);
  });
