#!/usr/bin/env npx ts-node
export {};
/**
 * Post-deploy smoke test.
 * Usage:
 *   GATEWAY_URL=<url> \
 *   CLIENT_ID=<id> \
 *   CLIENT_SECRET=<secret> \
 *   COGNITO_TOKEN_URL=<url> \
 *   npx ts-node scripts/test-connection.ts
 *
 * Optionally set TEST_THING_NAME=esp32-01 to also test get_sensor_readings.
 */

const GATEWAY_URL = process.env.GATEWAY_URL;
const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;
const COGNITO_TOKEN_URL = process.env.COGNITO_TOKEN_URL;

if (!GATEWAY_URL || !CLIENT_ID || !CLIENT_SECRET || !COGNITO_TOKEN_URL) {
  console.error(
    "Missing required env vars: GATEWAY_URL, CLIENT_ID, CLIENT_SECRET, COGNITO_TOKEN_URL"
  );
  process.exit(1);
}

async function getToken(): Promise<string> {
  const credentials = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString(
    "base64"
  );
  const res = await fetch(COGNITO_TOKEN_URL!, {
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

async function mcpRequest(token: string, body: object): Promise<unknown> {
  const res = await fetch(GATEWAY_URL!, {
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
    console.log(
      `4. Calling get_sensor_readings for ${process.env.TEST_THING_NAME}...`
    );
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
