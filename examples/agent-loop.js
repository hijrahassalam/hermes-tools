/**
 * hermes-tools/examples/agent-loop.js
 * Full agent loop with tool calling.
 *
 * Demonstrates the handleToolLoop function — the core agentic pattern:
 * LLM sees tools → calls a tool → we execute → feed result back → repeat.
 *
 * Run: OPENAI_API_KEY=sk-... node examples/agent-loop.js
 *
 * ⚠️ CRITICAL FINDING:
 * Thinking models (mimo-v2.5-pro, deepseek-reasoner) fail with complex
 * tool-calling prompts. They consume all tokens on internal reasoning,
 * leaving content and tool_calls null. Use non-thinking models instead.
 */

import {
  createToolRegistry,
  handleToolLoop,
  createProvider,
  createFailoverClient,
  getPreset,
} from '../src/index.js';

// ─── Setup tools ────────────────────────────────────────────────────

const tools = createToolRegistry();

// Tool: Get weather
tools.register('get_weather', async ({ location }) => {
  const data = {
    'New York': { temp: 22, condition: 'sunny' },
    'London': { temp: 15, condition: 'rainy' },
    'Tokyo': { temp: 28, condition: 'humid' },
  };
  return data[location] || { temp: 20, condition: 'unknown' };
}, {
  description: 'Get the current weather for a given location',
  parameters: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'City name' },
    },
    required: ['location'],
  },
  tags: ['search'],
});

// Tool: Calculate math
tools.register('calculate', async ({ expression }) => {
  // Simple safe math evaluator (production: use a proper parser)
  try {
    const result = Function(`"use strict"; return (${expression})`)();
    return { expression, result };
  } catch (err) {
    return { expression, error: err.message };
  }
}, {
  description: 'Evaluate a mathematical expression',
  parameters: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: 'Math expression to evaluate' },
    },
    required: ['expression'],
  },
  tags: ['compute'],
});

// Tool: Current time
tools.register('get_current_time', async () => {
  return { datetime: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}, {
  description: 'Get the current date and time',
  parameters: { type: 'object', properties: {} },
  tags: ['utility'],
});

// ─── Agent loop ─────────────────────────────────────────────────────

async function main() {
  const apiKey = process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.log('⚠️  Set OPENAI_API_KEY or OPENROUTER_API_KEY to run this example.');
    console.log('   Running in demo mode with simulated LLM...\n');

    await demoMode();
    return;
  }

  // Create provider (uses OpenRouter by default for multi-model access)
  const provider = createProvider({
    ...getPreset('openrouter', { apiKey }),
    model: 'anthropic/claude-sonnet-4',
  });

  // The callLLM function wraps the provider
  async function callLLM(messages, toolSchemas) {
    console.log(`  📡 Calling LLM with ${messages.length} messages and ${toolSchemas.length} tools...`);
    return provider.chatCompletion({
      messages,
      tools: toolSchemas,
      tool_choice: 'auto',
      max_tokens: 1024,
    });
  }

  // Execute tool function
  async function executeTool(name, args) {
    console.log(`  🔧 Executing: ${name}(${JSON.stringify(args)})`);
    const result = await tools.callTool(name, args);
    if (result.error) throw new Error(result.error);
    return result.result;
  }

  // Run the agent loop
  console.log('🤖 Running agent loop...\n');

  const messages = [
    { role: 'system', content: 'You are a helpful assistant. Use the provided tools to answer questions.' },
    { role: 'user', content: 'What is the weather in Tokyo, and what is 235 * 42?' },
  ];

  const result = await handleToolLoop(callLLM, executeTool, messages, tools.getTools(), {
    maxSteps: 5,
    onToolCall: (name, args) => console.log(`  📞 LLM wants to call: ${name}`),
    onResponse: (content) => {
      if (content) console.log(`  💬 LLM says: ${content.slice(0, 100)}...`);
    },
  });

  console.log('\n✅ Agent loop complete!');
  console.log(`   Steps: ${result.steps}`);
  console.log(`   Tool calls: ${result.toolCallsMade}`);
  console.log(`   Final answer: ${result.finalContent}`);
}

// ─── Demo mode (no API key needed) ─────────────────────────────────

async function demoMode() {
  console.log('🎮 Demo mode — simulating LLM tool calling\n');

  // Simulate an LLM that always calls tools
  let step = 0;
  async function simulatedLLM(messages, toolSchemas) {
    step++;
    if (step === 1) {
      // First call: ask for weather and calculation
      return {
        choices: [{
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call_001',
                type: 'function',
                function: { name: 'get_weather', arguments: '{"location":"Tokyo"}' },
              },
              {
                id: 'call_002',
                type: 'function',
                function: { name: 'calculate', arguments: '{"expression":"235 * 42"}' },
              },
            ],
          },
        }],
      };
    }
    // Second call: give final answer
    return {
      choices: [{
        message: {
          content: 'The weather in Tokyo is 28°C and humid. And 235 × 42 = 9,870.',
          tool_calls: [],
        },
      }],
    };
  }

  async function executeTool(name, args) {
    console.log(`  🔧 Executing: ${name}(${JSON.stringify(args)})`);
    const result = await tools.callTool(name, args);
    return result.result;
  }

  const result = await handleToolLoop(
    simulatedLLM,
    executeTool,
    [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'user', content: 'What is the weather in Tokyo, and what is 235 * 42?' },
    ],
    tools.getTools(),
    {
      maxSteps: 5,
      onToolCall: (name) => console.log(`  📞 LLM wants to call: ${name}`),
      onResponse: (content) => {
        if (content) console.log(`  💬 LLM says: ${content}`);
      },
    }
  );

  console.log('\n✅ Agent loop complete!');
  console.log(`   Steps: ${result.steps}`);
  console.log(`   Tool calls: ${result.toolCallsMade}`);
  console.log(`   Final answer: ${result.finalContent}`);
}

main().catch(console.error);
