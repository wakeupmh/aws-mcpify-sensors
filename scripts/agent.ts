#!/usr/bin/env npx ts-node
/**
 * Sensor agent — natural language interface to the ESP32 MCP gateway.
 *
 * Usage:
 *   GATEWAY_URL=<url> \
 *   CLIENT_ID=<id> \
 *   CLIENT_SECRET=<secret> \
 *   COGNITO_TOKEN_URL=<domain>/oauth2/token \
 *   ANTHROPIC_API_KEY=<key> \
 *   npx ts-node scripts/agent.ts "What's the current humidity on esp32-01?"
 */

import Anthropic from "@anthropic-ai/sdk";

// ── Config ──────────────────────────────────────────────────────────────────

const GATEWAY_URL = requireEnv("GATEWAY_URL");
const CLIENT_ID = requireEnv("CLIENT_ID");
const CLIENT_SECRET = requireEnv("CLIENT_SECRET");
const COGNITO_TOKEN_URL = requireEnv("COGNITO_TOKEN_URL");
const MODEL = "claude-sonnet-4-6";

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return val;
}

// ── Auth ─────────────────────────────────────────────────────────────────────

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.value;
  }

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
  const data = (await res.json()) as { access_token: string; expires_in: number };

  cachedToken = {
    value: data.access_token,
    expiresAt: now + data.expires_in * 1000,
  };
  return cachedToken.value;
}

// ── MCP client ───────────────────────────────────────────────────────────────

let mcpRequestId = 0;

async function mcpCall(method: string, params: object = {}): Promise<any> {
  const token = await getToken();
  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++mcpRequestId,
      method,
      params,
    }),
  });

  if (!res.ok) throw new Error(`Gateway error ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { result?: any; error?: any };
  if (body.error) throw new Error(`MCP error: ${JSON.stringify(body.error)}`);
  return body.result;
}

// ── Tool discovery ────────────────────────────────────────────────────────────

type McpTool = {
  name: string;
  description: string;
  inputSchema: object;
};

async function listTools(): Promise<Anthropic.Tool[]> {
  const result = await mcpCall("tools/list");
  return (result.tools as McpTool[]).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema as Anthropic.Tool["input_schema"],
  }));
}

async function callTool(name: string, args: object): Promise<string> {
  const result = await mcpCall("tools/call", { name, arguments: args });
  // MCP returns content as an array of { type, text } blocks
  if (Array.isArray(result?.content)) {
    return result.content
      .map((c: { type: string; text?: string }) => c.text ?? JSON.stringify(c))
      .join("\n");
  }
  return JSON.stringify(result);
}

// ── Agent loop ────────────────────────────────────────────────────────────────

async function run(userMessage: string) {
  const anthropic = new Anthropic();

  console.log(`\nUser: ${userMessage}\n`);

  const tools = await listTools();
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: userMessage },
  ];

  while (true) {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system:
        "You are a sensor monitoring assistant. You have access to ESP32 IoT devices " +
        "that measure humidity and soil moisture. Use the available tools to answer " +
        "questions about sensor readings and device status. Always include units in your answers.",
      tools,
      messages,
    });

    // Collect text output as we go
    for (const block of response.content) {
      if (block.type === "text" && block.text) {
        process.stdout.write(block.text);
      }
    }

    // Done — no tool calls
    if (response.stop_reason === "end_turn") {
      console.log("\n");
      break;
    }

    // Execute tool calls
    if (response.stop_reason === "tool_use") {
      const toolUseBlocks = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
      );

      // Add assistant turn (including tool_use blocks)
      messages.push({ role: "assistant", content: response.content });

      // Execute each tool and collect results
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const block of toolUseBlocks) {
        console.log(`\n[calling ${block.name}(${JSON.stringify(block.input)})]`);
        const output = await callTool(block.name, block.input as object);
        console.log(`[result: ${output}]`);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: output,
        });
      }

      // Add tool results turn
      messages.push({ role: "user", content: toolResults });
    }
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

const userMessage = process.argv.slice(2).join(" ") || "List all devices and show me their current sensor readings.";
run(userMessage).catch((e) => {
  console.error("Agent error:", e.message);
  process.exit(1);
});
