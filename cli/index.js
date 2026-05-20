#!/usr/bin/env node

/**
 * hermes-tools/cli/index.js
 * CLI for hermes-tools — register, list, test, export, and test compatibility.
 *
 * Uses node:util parseArgs — zero dependencies.
 *
 * Commands:
 *   hermes-tools register <name> --desc "..." --params '{...}' [--tag t1,t2]
 *   hermes-tools list [--tag search]
 *   hermes-tools test <name> --args '{...}'
 *   hermes-tools compat [--models mimo,deepseek,kimi]
 *   hermes-tools export [--output tools.json]
 *   hermes-tools schema <name>
 *   hermes-tools help
 */

import { parseArgs } from 'node:util';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createToolRegistry, toOpenAIFormat, toAnthropicFormat } from '../src/index.js';

// ─── Persistent storage path ────────────────────────────────────────

const DATA_FILE = resolve(process.env.HOME || '/tmp', '.hermes-tools.json');

// ─── Load or create registry ────────────────────────────────────────

function loadRegistry() {
  const registry = createToolRegistry();

  if (existsSync(DATA_FILE)) {
    try {
      const data = JSON.parse(readFileSync(DATA_FILE, 'utf-8'));
      registry.import(data);
    } catch {
      // Ignore corrupt file
    }
  }

  return registry;
}

function saveRegistry(registry) {
  const data = registry.export();
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// ─── Command handlers ───────────────────────────────────────────────

const commands = {
  /**
   * Register a new tool.
   */
  register(args, flags) {
    const name = args[0];
    if (!name) {
      console.error('Error: tool name is required');
      console.error('Usage: hermes-tools register <name> --desc "..." --params \'{...}\'');
      process.exit(1);
    }

    const description = flags.desc || flags.description || `Tool: ${name}`;
    let parameters = { type: 'object', properties: {} };
    if (flags.params) {
      try {
        parameters = JSON.parse(flags.params);
      } catch (err) {
        console.error(`Error: invalid JSON in --params: ${err.message}`);
        process.exit(1);
      }
    }

    const tags = flags.tag ? flags.tag.split(',').map(t => t.trim()) : [];
    const version = flags.version || '1.0.0';

    const registry = loadRegistry();

    // Register with a placeholder handler
    registry.register(name, (toolArgs) => {
      console.log(`[placeholder] ${name} called with:`, JSON.stringify(toolArgs));
      return { status: 'ok', input: toolArgs };
    }, { description, parameters, tags, version });

    saveRegistry(registry);

    console.log(`✅ Registered tool: ${name}`);
    console.log(`   Description: ${description}`);
    console.log(`   Parameters:  ${JSON.stringify(parameters)}`);
    if (tags.length) console.log(`   Tags:        ${tags.join(', ')}`);
  },

  /**
   * List registered tools.
   */
  list(args, flags) {
    const registry = loadRegistry();
    const tag = flags.tag;
    const tools = registry.list(tag);

    if (tools.length === 0) {
      console.log(tag ? `No tools found with tag "${tag}".` : 'No tools registered.');
      console.log('Register one with: hermes-tools register <name> --desc "..."');
      return;
    }

    console.log(`\n📦 Registered Tools (${tools.length}${tag ? `, tag: ${tag}` : ''}):\n`);

    for (const tool of tools) {
      const tagStr = tool.tags.length ? ` [${tool.tags.join(', ')}]` : '';
      console.log(`  • ${tool.name} v${tool.version}${tagStr}`);
      console.log(`    ${tool.description}`);

      // Show parameter names
      const params = tool.parameters?.properties || {};
      const paramNames = Object.keys(params);
      if (paramNames.length) {
        console.log(`    Parameters: ${paramNames.join(', ')}`);
      }
      console.log();
    }
  },

  /**
   * Test-execute a tool.
   */
  async test(args, flags) {
    const name = args[0];
    if (!name) {
      console.error('Error: tool name is required');
      console.error('Usage: hermes-tools test <name> --args \'{...}\'');
      process.exit(1);
    }

    const registry = loadRegistry();
    if (!registry.has(name)) {
      console.error(`Error: tool "${name}" not found.`);
      console.error(`Available tools: ${registry.list().map(t => t.name).join(', ') || 'none'}`);
      process.exit(1);
    }

    let toolArgs = {};
    if (flags.args) {
      try {
        toolArgs = JSON.parse(flags.args);
      } catch (err) {
        console.error(`Error: invalid JSON in --args: ${err.message}`);
        process.exit(1);
      }
    }

    console.log(`\n🧪 Testing tool: ${name}`);
    console.log(`   Arguments: ${JSON.stringify(toolArgs)}\n`);

    const result = await registry.callTool(name, toolArgs);

    if (result.error) {
      console.log(`❌ Error: ${result.error}`);
    } else {
      console.log(`✅ Result: ${JSON.stringify(result.result, null, 2)}`);
    }
    console.log(`   Duration: ${Math.round(result.duration)}ms`);
    console.log(`   Attempts: ${result.attempts}`);
  },

  /**
   * Test model compatibility.
   */
  async compat(args, flags) {
    const models = flags.models
      ? flags.models.split(',').map(m => m.trim())
      : ['deepseek-chat', 'kimi-k2', 'qwen3-235b-a22b'];

    const apiKey = flags.key || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      console.error('Error: API key required. Set --key or OPENROUTER_API_KEY env var.');
      process.exit(1);
    }

    const baseUrl = flags.url || 'https://openrouter.ai/api/v1';

    console.log(`\n🔍 Testing tool calling compatibility...\n`);
    console.log(`   Provider: ${baseUrl}`);
    console.log(`   Models:   ${models.join(', ')}\n`);

    const { testCompatibilityMatrix } = await import('../src/compat.js');

    const configs = models.map(model => ({
      baseUrl,
      apiKey,
      model,
      provider: 'openrouter',
    }));

    const registry = loadRegistry();
    const tools = registry.getAllSchemas();

    // Use a test tool if none registered
    const testTools = tools.length > 0 ? tools : [{
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'Get weather for a location',
        parameters: {
          type: 'object',
          properties: { location: { type: 'string' } },
          required: ['location'],
        },
      },
    }];

    const results = await testCompatibilityMatrix(testTools, configs);

    // Print results
    for (const r of results) {
      const status = r.supportsTools ? '✅' : '❌';
      const thinking = r.isThinkingModel ? ' ⚠️ THINKING MODEL' : '';
      console.log(`${status} ${r.model}${thinking}`);
      console.log(`   Tools: ${r.supportsTools} | Tool Choice: ${r.supportsToolChoice} | Latency: ${r.avgLatency || 'N/A'}ms`);
      if (r.note) console.log(`   Note: ${r.note}`);
      if (r.error) console.log(`   Error: ${r.error}`);
      console.log();
    }
  },

  /**
   * Export tool definitions.
   */
  export(args, flags) {
    const registry = loadRegistry();
    const data = registry.export();

    const format = flags.format || 'openai';
    let output;

    if (format === 'anthropic') {
      const schemas = registry.getAllSchemas();
      const { toAnthropicFormat } = require('../src/schema.js');
      output = JSON.stringify(toAnthropicFormat(schemas), null, 2);
    } else if (format === 'generic') {
      const schemas = registry.getAllSchemas();
      const { toGenericFormat } = require('../src/schema.js');
      output = JSON.stringify(toGenericFormat(schemas), null, 2);
    } else {
      output = JSON.stringify(data, null, 2);
    }

    const outFile = flags.output;
    if (outFile) {
      writeFileSync(resolve(outFile), output);
      console.log(`✅ Exported ${Object.keys(data.tools).length} tools to ${outFile}`);
    } else {
      console.log(output);
    }
  },

  /**
   * Show OpenAI-compatible schema for a tool.
   */
  schema(args) {
    const name = args[0];
    if (!name) {
      console.error('Error: tool name is required');
      console.error('Usage: hermes-tools schema <name>');
      process.exit(1);
    }

    const registry = loadRegistry();
    const toolSchema = registry.getSchema(name);

    if (!toolSchema) {
      console.error(`Error: tool "${name}" not found.`);
      process.exit(1);
    }

    console.log(`\n📋 Schema for "${name}" (OpenAI format):\n`);
    console.log(JSON.stringify(toolSchema, null, 2));
  },

  /**
   * Show help.
   */
  help() {
    console.log(`
🔧 hermes-tools — Universal tool calling for LLM agents

Usage: hermes-tools <command> [options]

Commands:
  register <name>    Register a new tool
    --desc "..."       Tool description
    --params '{...}'   JSON Schema for parameters
    --tag t1,t2        Comma-separated tags
    --version "1.0.0"  Tool version

  list               List registered tools
    --tag <tag>        Filter by tag

  test <name>        Test-execute a tool
    --args '{...}'     Arguments to pass

  compat             Test model compatibility
    --models m1,m2     Comma-separated model names
    --key <key>        API key (or set OPENROUTER_API_KEY)
    --url <url>        API base URL

  export             Export tool definitions
    --output <file>    Output file (default: stdout)
    --format <fmt>     Format: openai, anthropic, generic

  schema <name>      Show tool schema (OpenAI format)

  help               Show this help

Examples:
  hermes-tools register search --desc "Search the web" --params '{"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}'
  hermes-tools list --tag search
  hermes-tools test search --args '{"query":"hello world"}'
  hermes-tools compat --models deepseek-chat,kimi-k2
  hermes-tools export --output my-tools.json
`);
  },
};

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
  const { values: flags, positionals } = parseArgs({
    options: {
      desc: { type: 'string' },
      description: { type: 'string' },
      params: { type: 'string' },
      tag: { type: 'string' },
      version: { type: 'string' },
      args: { type: 'string' },
      models: { type: 'string' },
      key: { type: 'string' },
      url: { type: 'string' },
      output: { type: 'string' },
      format: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
    strict: false,
  });

  const command = positionals[0] || (flags.help ? 'help' : 'help');
  const args = positionals.slice(1);

  if (flags.help && command !== 'help') {
    commands.help();
    return;
  }

  if (!commands[command]) {
    console.error(`Unknown command: ${command}`);
    console.error('Run "hermes-tools help" for usage.');
    process.exit(1);
  }

  await commands[command](args, flags);
}

main().catch(err => {
  console.error(`Fatal: ${err.message}`);
  process.exit(1);
});
