# 🔧 hermes-tools

**Universal Tool Calling for LLM Agents — Define once, call from any model.**

[![npm version](https://img.shields.io/npm/v/hermes-tools.svg)](https://npmjs.com/package/hermes-tools)
[![license](https://img.shields.io/npm/l/hermes-tools.svg)](LICENSE)
[![node](https://img.shields.io/node/v/hermes-tools.svg)](package.json)
[![zero deps](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)

A zero-dependency CLI + library for defining, registering, and executing tools across multiple LLM providers with automatic schema generation and compatibility testing.

---

## ✨ Features

- **Auto Schema Generation** — Generate OpenAI-compatible schemas from JSDoc or explicit definitions
- **Multi-Model Compatibility** — Test tool calling across providers with a single command
- **Tool Registry** — Register, tag, filter, and manage tools with validation
- **Agent Loop** — Built-in agentic tool loop (LLM → tool → result → repeat)
- **Provider Abstraction** — Preset configs for OpenRouter, DeepSeek, Xiaomi, MiniMax, and more
- **Failover** — Automatic failover between providers on error
- **Rate Limiting** — Per-provider rate limiting with token-bucket algorithm
- **CLI** — Full command-line interface for registration, testing, and export
- **Zero Dependencies** — Pure ESM, runs on Node.js 18+ with nothing extra

---

## 🚀 Quick Start

### 1. Install

```bash
npm install hermes-tools
# or use directly
git clone https://github.com/your-org/hermes-tools.git
cd hermes-tools
```

### 2. Register Tools

```js
import { createToolRegistry } from 'hermes-tools';

const tools = createToolRegistry();

// Register a tool with explicit schema
tools.register('get_weather', async ({ location }) => {
  const res = await fetch(`https://api.weather.com/${location}`);
  return res.json();
}, {
  description: 'Get the current weather for a given location',
  parameters: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'City name' },
    },
    required: ['location'],
  },
  tags: ['search', 'weather'],
});
```

### 3. Call from LLM

```js
import { createProvider, handleToolLoop } from 'hermes-tools';

const provider = createProvider({
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: process.env.OPENROUTER_API_KEY,
  model: 'anthropic/claude-sonnet-4',
});

// Run agent loop
const result = await handleToolLoop(
  (messages, toolSchemas) => provider.chatCompletion({ messages, tools: toolSchemas }),
  (name, args) => tools.callTool(name, args).then(r => r.result),
  [{ role: 'user', content: 'What is the weather in Tokyo?' }],
  tools.getTools(),
);

console.log(result.finalContent);
```

---

## 📦 Architecture

```
┌─────────────────────────────────────────────────────┐
│                    hermes-tools                      │
├─────────────────────────────────────────────────────┤
│                                                      │
│  ┌─────────┐   ┌──────────┐   ┌──────────────────┐ │
│  │ Schema   │   │ Registry │   │ Executor         │ │
│  │ Generator│──▶│ (store)  │──▶│ (run + timeout)  │ │
│  └─────────┘   └──────────┘   └──────────────────┘ │
│       │              │               │               │
│       ▼              ▼               ▼               │
│  ┌─────────────────────────────────────────────┐    │
│  │         Response Parser + Agent Loop         │    │
│  │    (parse tool_calls → execute → repeat)     │    │
│  └─────────────────────────────────────────────┘    │
│                       │                              │
│       ┌───────────────┼───────────────┐             │
│       ▼               ▼               ▼             │
│  ┌─────────┐   ┌──────────┐   ┌──────────┐        │
│  │ OpenAI   │   │ Anthropic│   │ Custom   │        │
│  │ Provider │   │ Provider │   │ Provider │        │
│  └─────────┘   └──────────┘   └──────────┘        │
│                                                      │
│  ┌─────────────────────────────────────────────┐    │
│  │         Compatibility Tester                 │    │
│  │    (test models, detect quirks, matrix)      │    │
│  └─────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────┘
```

---

## 🖥️ CLI Reference

```bash
# Register a tool
hermes-tools register <name> --desc "..." --params '{"type":"object",...}' [--tag t1,t2]

# List tools
hermes-tools list [--tag search]

# Test-execute a tool
hermes-tools test <name> --args '{"key":"value"}'

# Test model compatibility
hermes-tools compat --models deepseek-chat,kimi-k2 [--key sk-...] [--url https://...]

# Export tool definitions
hermes-tools export [--output tools.json] [--format openai|anthropic|generic]

# Show schema
hermes-tools schema <name>

# Help
hermes-tools help
```

---

## 📚 API Reference

### `createToolRegistry(config?)`

Create a unified tool registry.

**Config:**
- `defaultTimeout` (30000) — Tool execution timeout in ms
- `defaultRetries` (0) — Default retry attempts
- `backoffMs` (1000) — Base backoff between retries

**Returns:**
- `.register(name, fn, schema?)` — Register a tool
- `.callTool(name, args?, options?)` — Execute a tool
- `.callToolsParallel(calls)` — Execute multiple tools in parallel
- `.getTools()` — Get all tool schemas (OpenAI format)
- `.getSchema(name)` — Get a single tool schema
- `.getAllSchemas()` — Get all schemas
- `.list(tag?)` — List tools, optionally by tag
- `.has(name)` — Check if a tool is registered
- `.remove(name)` — Remove a tool
- `.clear()` — Remove all tools
- `.export()` — Export as JSON
- `.import(data, handler?)` — Import from JSON
- `.getTags()` — Get all unique tags
- `.getMetrics()` — Execution metrics
- `.size` — Number of registered tools

### Schema Module

```js
import { generateSchema, inferSchema, validateSchema } from 'hermes-tools';

// Explicit schema generation
generateSchema('search', 'Search the web', { type: 'object', properties: { query: { type: 'string' } } });

// Auto-infer from JSDoc
inferSchema(myFunction);

// Validate
validateSchema(mySchema);
```

### Provider Module

```js
import { createProvider, createFailoverClient, getPreset, listPresets } from 'hermes-tools';

// Single provider
const provider = createProvider({
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-...',
  model: 'gpt-4o',
});

// Failover across multiple providers
const client = createFailoverClient([
  { name: 'openrouter', apiKey: 'sk-or-...' },
  { name: 'deepseek', apiKey: 'sk-ds-...' },
]);

// Use presets
const config = getPreset('openrouter', { apiKey: 'sk-...' });
```

### Response Module

```js
import { parseToolCalls, handleToolLoop, formatToolResult } from 'hermes-tools';

// Parse any LLM response format
const calls = parseToolCalls(openaiResponse);
const calls = parseToolCalls(anthropicResponse);

// Full agent loop
const result = await handleToolLoop(callLLM, executeTool, messages, tools, {
  maxSteps: 10,
  onToolCall: (name, args) => console.log(`Calling ${name}...`),
});
```

### Compatibility Module

```js
import { testCompatibility, testCompatibilityMatrix, generateCompatibilityMatrix } from 'hermes-tools';

// Test one model
const result = await testCompatibility(tools, {
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: 'sk-...',
  model: 'deepseek-chat',
});

// Test multiple models
const results = await testCompatibilityMatrix(tools, configs);
console.log(generateCompatibilityMatrix(results));
```

---

## 📊 Compatibility Matrix

Based on real-world production testing:

| Model | Tool Calling | Thinking | Notes |
|-------|-------------|----------|-------|
| anthropic/claude-sonnet-4 | ✅ | ❌ | Excellent tool support |
| deepseek/deepseek-chat-v3-0324 | ✅ | ❌ | Reliable tool calling |
| moonshotai/kimi-k2 | ✅ | ❌ | May need explicit `tool_choice` |
| qwen/qwen3-235b-a22b | ⚠️ | ✅ | Thinking model — see pitfalls |
| mimo-v2.5-pro | ⚠️ | ✅ | Thinking model — see pitfalls |
| deepseek-reasoner | ⚠️ | ✅ | Thinking model — see pitfalls |
| google/gemini-2.5-flash-preview | ✅ | ❌ | Good tool support |

---

## ⚠️ Pitfalls & Gotchas

### 🧠 Thinking Models Fail with Tool Calling

**This is the most critical finding from production testing.**

Thinking models (mimo-v2.5-pro, deepseek-reasoner, qwen3-235b-a22b) **fail with complex tool-calling prompts**. They consume all tokens on internal reasoning, leaving `content: null` and `tool_calls: null`.

**Symptoms:**
- LLM returns empty content and no tool_calls
- All tokens consumed by `reasoning_content` or `reasoning` field
- Works with simple prompts but fails with multi-tool schemas

**Solutions:**
1. Use non-thinking model variants (mimo-v2.5 instead of mimo-v2.5-pro, deepseek-chat instead of deepseek-reasoner)
2. Use `/no_think` directive (Qwen3) to disable reasoning
3. Reduce tool schema complexity
4. Increase max_tokens significantly

```js
// ❌ This fails — thinking model consumes all tokens
const provider = createProvider({ model: 'deepseek-reasoner', ... });

// ✅ This works — non-thinking variant
const provider = createProvider({ model: 'deepseek-chat', ... });
```

### 🔄 PM2 Restart Issues

When running tool-calling agents under PM2:
- **Always** add `--max-memory-restart 500M` — tool execution can spike memory
- Use `pm2 start --restart-delay 5000` to avoid rapid restart loops on API errors
- Monitor `pm2 logs` for rate limit 429s — they indicate the agent is hitting provider limits

### 🔑 Model-Specific Quirks

- **Kimi K2**: Requires explicit `tool_choice: "auto"` — omitting it may cause tool calls to be skipped
- **DeepSeek**: `deepseek-reasoner` and `deepseek-chat` have different endpoints and behavior
- **OpenRouter**: Pass `HTTP-Referer` and `X-Title` headers for rate limit priority
- **Temperature**: Always set `temperature: 0` or low value for reliable tool calling

### 📏 Rate Limits

Different providers have different rate limits. The built-in rate limiter handles this, but be aware:
- OpenRouter: 200 RPM on free tier, higher on paid
- DeepSeek: 60 RPM standard
- Set `OPENROUTER_API_KEY` environment variable for CLI commands

---

## 📄 License

MIT — Copyright © Hijrah Assalam
