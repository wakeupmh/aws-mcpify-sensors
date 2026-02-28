#!/usr/bin/env npx ts-node
export {};
/**
 * MCP stdio proxy — bridges Claude Desktop / Claude Code to the AgentCore Gateway.
 *
 * Reads MCP JSON-RPC from stdin, forwards to the gateway with a fresh Cognito token,
 * writes the response to stdout. Handles token refresh automatically.
 *
 * Claude Desktop config (~/.config/claude/claude_desktop_config.json):
 *   {
 *     "mcpServers": {
 *       "sensors": {
 *         "command": "npx",
 *         "args": ["ts-node", "/absolute/path/to/scripts/mcp-proxy.ts"],
 *         "env": {
 *           "GATEWAY_URL": "<GatewayUrl>",
 *           "CLIENT_ID": "<UserPoolClientId>",
 *           "CLIENT_SECRET": "<secret>",
 *           "COGNITO_TOKEN_URL": "<CognitoDomain>/oauth2/token"
 *         }
 *       }
 *     }
 *   }
 */

const GATEWAY_URL = process.env.GATEWAY_URL!;
const CLIENT_ID = process.env.CLIENT_ID!;
const CLIENT_SECRET = process.env.CLIENT_SECRET!;
const COGNITO_TOKEN_URL = process.env.COGNITO_TOKEN_URL!;

if (!GATEWAY_URL || !CLIENT_ID || !CLIENT_SECRET || !COGNITO_TOKEN_URL) {
  process.stderr.write(
    "mcp-proxy: missing env vars GATEWAY_URL, CLIENT_ID, CLIENT_SECRET, COGNITO_TOKEN_URL\n"
  );
  process.exit(1);
}

// ── Token cache ───────────────────────────────────────────────────────────────

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.value;
  }
  const creds = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
  const res = await fetch(COGNITO_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${creds}`,
    },
    body: "grant_type=client_credentials&scope=sensors%2Finvoke",
  });
  if (!res.ok) throw new Error(`Token error: ${await res.text()}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: data.access_token, expiresAt: now + data.expires_in * 1000 };
  return cachedToken.value;
}

// ── Proxy ─────────────────────────────────────────────────────────────────────

async function forward(line: string): Promise<void> {
  let request: object;
  try {
    request = JSON.parse(line);
  } catch {
    return; // ignore non-JSON lines
  }

  try {
    const token = await getToken();
    const res = await fetch(GATEWAY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(request),
    });
    const body = await res.text();
    process.stdout.write(body + "\n");
  } catch (e: any) {
    // Return a JSON-RPC error so the client sees a clean error
    const req = request as any;
    const errorResponse = JSON.stringify({
      jsonrpc: "2.0",
      id: req?.id ?? null,
      error: { code: -32603, message: e.message },
    });
    process.stdout.write(errorResponse + "\n");
  }
}

// ── stdin line reader ─────────────────────────────────────────────────────────

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk: string) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (line.trim()) await forward(line.trim());
  }
});

process.stdin.on("end", () => process.exit(0));
