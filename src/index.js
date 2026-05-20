/**
 * hermes-tools/src/index.js
 * Main entry point — exports the createToolRegistry factory and all modules.
 *
 * Usage:
 *   import { createToolRegistry } from 'hermes-tools';
 *
 *   const tools = createToolRegistry();
 *   tools.register('search', searchFn, { description: 'Search the web', parameters: {...} });
 *   const result = await tools.callTool('search', { query: 'hello' });
 *
 * Zero dependencies — pure ESM.
 */

import { ToolRegistry } from './registry.js';
import { createExecutor } from './executor.js';
import { generateSchema, inferSchema, validateSchema, toOpenAIFormat, toAnthropicFormat, toGenericFormat } from './schema.js';
import { parseToolCalls, handleToolLoop, formatToolResult, formatAssistantWithToolCalls } from './response.js';
import { testCompatibility, testCompatibilityMatrix, generateCompatibilityMatrix, KNOWN_QUIRKS } from './compat.js';
import { createProvider, createFailoverClient, getPreset, listPresets, PROVIDER_PRESETS } from './providers.js';

/**
 * Create a unified tool registry with execution capabilities.
 *
 * This is the main API surface — a high-level wrapper that combines
 * the registry, executor, and schema modules into a single interface.
 *
 * @param {object} [config] - Configuration
 * @param {number} [config.defaultTimeout=30000] - Default tool execution timeout
 * @param {number} [config.defaultRetries=0] - Default retry count
 * @param {number} [config.backoffMs=1000] - Base backoff for retries
 * @returns {object} Tool registry API
 */
export function createToolRegistry(config = {}) {
  const {
    defaultTimeout = 30000,
    defaultRetries = 0,
    backoffMs = 1000,
  } = config;

  const registry = new ToolRegistry();
  const executor = createExecutor(registry);

  return {
    /**
     * Register a tool.
     *
     * @param {string} name - Unique tool name
     * @param {Function} fn - Handler function
     * @param {object} [schema] - Tool definition
     * @param {string} [schema.description] - What the tool does
     * @param {object} [schema.parameters] - JSON Schema for parameters
     * @param {string[]} [schema.tags] - Categorization tags
     * @param {string} [schema.version] - Tool version
     * @returns {this}
     */
    register(name, fn, schema = {}) {
      registry.register(name, fn, schema);
      return this;
    },

    /**
     * Get all registered tool schemas (OpenAI format).
     *
     * @returns {object[]} Array of tool schemas
     */
    getTools() {
      return registry.getAllSchemas();
    },

    /**
     * Execute a registered tool.
     *
     * @param {string} name - Tool name
     * @param {object} [args] - Arguments to pass
     * @param {object} [options] - Execution options
     * @returns {Promise<import('./executor.js').ExecutionResult>}
     */
    async callTool(name, args, options) {
      return executor.execute(name, args, {
        timeout: options?.timeout ?? defaultTimeout,
        retries: options?.retries ?? defaultRetries,
        backoffMs: options?.backoffMs ?? backoffMs,
        ...options,
      });
    },

    /**
     * Execute multiple tools in parallel.
     *
     * @param {Array<{ name: string, args: object }>} calls
     * @returns {Promise<import('./executor.js').ExecutionResult[]>}
     */
    async callToolsParallel(calls) {
      return executor.executeParallel(
        calls.map(c => ({ ...c, options: { timeout: defaultTimeout, retries: defaultRetries } }))
      );
    },

    /**
     * Get a single tool's schema.
     *
     * @param {string} name - Tool name
     * @returns {object|undefined} OpenAI-format schema
     */
    getSchema(name) {
      return registry.getSchema(name);
    },

    /**
     * Get all tool schemas.
     *
     * @returns {object[]} Array of OpenAI-format schemas
     */
    getAllSchemas() {
      return registry.getAllSchemas();
    },

    /**
     * List registered tools, optionally filtered by tag.
     *
     * @param {string} [tag] - Filter by tag
     * @returns {object[]} Tool definitions
     */
    list(tag) {
      return registry.list(tag);
    },

    /**
     * Check if a tool is registered.
     *
     * @param {string} name - Tool name
     * @returns {boolean}
     */
    has(name) {
      return registry.has(name);
    },

    /**
     * Remove a tool.
     *
     * @param {string} name - Tool name
     * @returns {boolean}
     */
    remove(name) {
      return registry.remove(name);
    },

    /**
     * Remove all tools.
     */
    clear() {
      registry.clear();
    },

    /**
     * Export tool definitions as JSON.
     *
     * @returns {object} Serializable tool definitions
     */
    export() {
      return registry.export();
    },

    /**
     * Import tool definitions from JSON.
     *
     * @param {object} data - Exported data
     * @param {Function} [handler] - Default handler for imported tools
     * @returns {number} Number of tools imported
     */
    import(data, handler) {
      return registry.import(data, handler);
    },

    /**
     * Get unique tags across all registered tools.
     *
     * @returns {string[]}
     */
    getTags() {
      return registry.getTags();
    },

    /**
     * Get execution metrics.
     *
     * @returns {object} Metrics summary
     */
    getMetrics() {
      return executor.getMetrics();
    },

    /**
     * Number of registered tools.
     *
     * @returns {number}
     */
    get size() {
      return registry.size;
    },

    // ── Underlying instances for advanced use ──
    registry,
    executor,
  };
}

// ─── Re-export everything ───────────────────────────────────────────

export {
  // Schema
  generateSchema,
  inferSchema,
  validateSchema,
  toOpenAIFormat,
  toAnthropicFormat,
  toGenericFormat,

  // Registry
  ToolRegistry,

  // Execution
  createExecutor,

  // Response parsing
  parseToolCalls,
  handleToolLoop,
  formatToolResult,
  formatAssistantWithToolCalls,

  // Compatibility
  testCompatibility,
  testCompatibilityMatrix,
  generateCompatibilityMatrix,
  KNOWN_QUIRKS,

  // Providers
  createProvider,
  createFailoverClient,
  getPreset,
  listPresets,
  PROVIDER_PRESETS,
};
