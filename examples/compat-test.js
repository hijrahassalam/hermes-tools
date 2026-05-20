/**
 * hermes-tools/examples/compat-test.js
 * Test tool calling compatibility across multiple providers.
 *
 * Makes real API calls to check which models support tool calling,
 * detects thinking models, and generates a compatibility matrix.
 *
 * Run: OPENROUTER_API_KEY=sk-... node examples/compat-test.js
 *
 * ⚠️ CRITICAL FINDING:
 * Thinking models (mimo-v2.5-pro, deepseek-reasoner) fail with complex
 * tool-calling prompts — they consume all tokens on reasoning, leaving
 * content and tool_calls null. This script demonstrates the issue.
 */

import {
  testCompatibilityMatrix,
  generateCompatibilityMatrix,
  KNOWN_QUIRKS,
  createToolRegistry,
} from '../src/index.js';

// ─── Test tools ─────────────────────────────────────────────────────

const tools = createToolRegistry();

tools.register('get_weather', async ({ location }) => {
  return { location, temp: 22, condition: 'sunny' };
}, {
  description: 'Get current weather for a location',
  parameters: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'City name' },
    },
    required: ['location'],
  },
});

tools.register('calculate', async ({ expression }) => {
  return { expression, result: eval(expression) };
}, {
  description: 'Evaluate a math expression',
  parameters: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: 'Math expression' },
    },
    required: ['expression'],
  },
});

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.log('⚠️  Set OPENROUTER_API_KEY to run compatibility tests.');
    console.log('   Example: OPENROUTER_API_KEY=sk-or-... node examples/compat-test.js\n');

    // Show known quirks without API calls
    console.log('📋 Known Model Quirks (from production testing):\n');
    for (const [model, info] of Object.entries(KNOWN_QUIRKS)) {
      const icon = info.thinking ? '🧠' : '⚡';
      console.log(`${icon} ${model}`);
      console.log(`   Issue: ${info.issue}`);
      console.log(`   Fix:   ${info.recommendation}\n`);
    }
    return;
  }

  // Models to test — mix of thinking and non-thinking
  const models = [
    { model: 'deepseek/deepseek-chat-v3-0324', provider: 'openrouter' },
    { model: 'moonshotai/kimi-k2', provider: 'openrouter' },
    { model: 'qwen/qwen3-235b-a22b', provider: 'openrouter' },
  ];

  // Add extra models from CLI args
  if (process.argv[2]) {
    const extra = process.argv[2].split(',');
    for (const m of extra) {
      models.push({ model: m.trim(), provider: 'openrouter' });
    }
  }

  console.log('🔍 Testing tool calling compatibility...\n');
  console.log(`   Models: ${models.map(m => m.model).join(', ')}\n`);

  const configs = models.map(m => ({
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey,
    ...m,
  }));

  const testSchemas = tools.getAllSchemas();
  const results = await testCompatibilityMatrix(testSchemas, configs);

  // Print detailed results
  console.log('📊 Results:\n');
  for (const r of results) {
    const status = r.supportsTools ? '✅' : '❌';
    const thinking = r.isThinkingModel ? ' 🧠 THINKING' : '';

    console.log(`${status} ${r.model}${thinking}`);
    console.log(`   Supports Tools:     ${r.supportsTools}`);
    console.log(`   Supports ToolChoice: ${r.supportsToolChoice}`);
    console.log(`   Is Thinking Model:  ${r.isThinkingModel}`);
    console.log(`   Avg Latency:        ${r.avgLatency || 'N/A'}ms`);
    if (r.note) console.log(`   ⚠️  Note: ${r.note}`);
    if (r.error) console.log(`   ❌ Error: ${r.error}`);
    console.log();
  }

  // Generate matrix
  console.log('📋 Compatibility Matrix:\n');
  console.log(generateCompatibilityMatrix(results));
}

main().catch(console.error);
