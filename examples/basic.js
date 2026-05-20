/**
 * hermes-tools/examples/basic.js
 * Basic usage — register tools and execute them.
 *
 * Run: node examples/basic.js
 */

import { createToolRegistry, inferSchema } from '../src/index.js';

// ─── Create registry ────────────────────────────────────────────────

const tools = createToolRegistry({ defaultTimeout: 5000 });

// ─── Register a simple tool ─────────────────────────────────────────

tools.register('get_weather', async ({ location, units = 'celsius' }) => {
  // Simulated weather data
  const weather = {
    'New York': { temp: 22, condition: 'sunny', humidity: 45 },
    'London': { temp: 15, condition: 'cloudy', humidity: 72 },
    'Tokyo': { temp: 28, condition: 'humid', humidity: 80 },
  };

  const data = weather[location] || { temp: 20, condition: 'unknown', humidity: 50 };
  const temp = units === 'fahrenheit' ? Math.round(data.temp * 9 / 5 + 32) : data.temp;

  return {
    location,
    temperature: `${temp}°${units === 'fahrenheit' ? 'F' : 'C'}`,
    condition: data.condition,
    humidity: `${data.humidity}%`,
    timestamp: new Date().toISOString(),
  };
}, {
  description: 'Get current weather for a location',
  parameters: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'City name' },
      units: { type: 'string', enum: ['celsius', 'fahrenheit'], description: 'Temperature units' },
    },
    required: ['location'],
  },
  tags: ['weather', 'search'],
});

// ─── Register with auto-inferred schema ─────────────────────────────

/**
 * Calculate the sum of two numbers.
 * @param {number} a - First number
 * @param {number} b - Second number
 * @returns {number} The sum
 */
function add({ a, b }) {
  return a + b;
}

// inferSchema reads the JSDoc and function signature
const addSchema = inferSchema(add);
tools.register('add', add, addSchema.function);

// ─── Execute tools ──────────────────────────────────────────────────

async function main() {
  console.log('🔧 hermes-tools — Basic Example\n');

  // List registered tools
  console.log(`Registered ${tools.size} tools:`);
  for (const tool of tools.list()) {
    console.log(`  • ${tool.name}: ${tool.description}`);
  }
  console.log();

  // Execute get_weather
  console.log('--- Calling get_weather("Tokyo") ---');
  const weather = await tools.callTool('get_weather', { location: 'Tokyo' });
  console.log('Result:', JSON.stringify(weather.result, null, 2));
  console.log(`Duration: ${Math.round(weather.duration)}ms\n`);

  // Execute add
  console.log('--- Calling add(42, 58) ---');
  const sum = await tools.callTool('add', { a: 42, b: 58 });
  console.log('Result:', sum.result);
  console.log(`Duration: ${Math.round(sum.duration)}ms\n`);

  // Show OpenAI-compatible schema
  console.log('--- OpenAI Schema for get_weather ---');
  console.log(JSON.stringify(tools.getSchema('get_weather'), null, 2));
  console.log();

  // Export all tools
  console.log('--- Exported Tool Definitions ---');
  console.log(JSON.stringify(tools.export(), null, 2));
}

main().catch(console.error);
