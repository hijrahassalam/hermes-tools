/**
 * hermes-tools/src/registry.js
 * Tool registry with tag-based filtering, validation, and JSON export/import.
 *
 * Central store for tool definitions. Validates schemas on registration,
 * supports tag-based discovery, and provides export/import for persistence.
 *
 * Zero dependencies — pure ESM.
 */

import { validateSchema, generateSchema } from './schema.js';

/**
 * ToolRegistry — manages tool definitions.
 *
 * @example
 *   const registry = new ToolRegistry();
 *   registry.register('search', searchFn, {
 *     description: 'Search the web',
 *     parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
 *     tags: ['search', 'web'],
 *   });
 */
export class ToolRegistry {
  #tools = new Map();

  /**
   * Register a tool.
   *
   * @param {string} name - Unique tool name
   * @param {Function} handler - The function to execute
   * @param {object} options - Tool options
   * @param {string} options.description - What the tool does
   * @param {object} options.parameters - JSON Schema for parameters
   * @param {string[]} [options.tags=[]] - Tags for categorization
   * @param {string} [options.version='1.0.0'] - Tool version
   * @returns {ToolRegistry} this (for chaining)
   */
  register(name, handler, options = {}) {
    if (!name || typeof name !== 'string') {
      throw new Error('Tool name must be a non-empty string');
    }
    if (typeof handler !== 'function') {
      throw new Error(`Tool "${name}" handler must be a function`);
    }

    const {
      description = `Tool: ${name}`,
      parameters = { type: 'object', properties: {} },
      tags = [],
      version = '1.0.0',
    } = options;

    // Generate and validate the schema
    const schema = generateSchema(name, description, parameters);
    const validation = validateSchema(schema);
    if (!validation.valid) {
      throw new Error(
        `Invalid schema for tool "${name}": ${validation.errors.join(', ')}`
      );
    }

    // Store tool definition
    this.#tools.set(name, {
      name,
      description,
      parameters,
      handler,
      tags: Array.isArray(tags) ? tags : [tags],
      version,
      schema,
      registeredAt: Date.now(),
    });

    return this;
  }

  /**
   * Get a tool definition by name.
   *
   * @param {string} name - Tool name
   * @returns {object|undefined} Tool definition or undefined
   */
  get(name) {
    return this.#tools.get(name);
  }

  /**
   * List all registered tools, optionally filtered by tag.
   *
   * @param {string} [tag] - Optional tag to filter by
   * @returns {object[]} Array of tool definitions (without handler)
   */
  list(tag) {
    const tools = Array.from(this.#tools.values());
    const filtered = tag
      ? tools.filter(t => t.tags.includes(tag))
      : tools;

    // Return safe copies (without handler function)
    return filtered.map(({ handler, schema, registeredAt, ...rest }) => rest);
  }

  /**
   * Get the full tool object including handler.
   *
   * @param {string} name - Tool name
   * @returns {object|undefined} Full tool definition
   */
  getFull(name) {
    return this.#tools.get(name);
  }

  /**
   * Get all tool schemas (for sending to LLM providers).
   *
   * @returns {object[]} Array of OpenAI-format tool schemas
   */
  getAllSchemas() {
    return Array.from(this.#tools.values()).map(t => t.schema);
  }

  /**
   * Get a single tool's schema.
   *
   * @param {string} name - Tool name
   * @returns {object|undefined} OpenAI-format tool schema
   */
  getSchema(name) {
    return this.#tools.get(name)?.schema;
  }

  /**
   * Remove a tool by name.
   *
   * @param {string} name - Tool name
   * @returns {boolean} Whether the tool was removed
   */
  remove(name) {
    return this.#tools.delete(name);
  }

  /**
   * Remove all registered tools.
   */
  clear() {
    this.#tools.clear();
  }

  /**
   * Get the number of registered tools.
   *
   * @returns {number}
   */
  get size() {
    return this.#tools.size;
  }

  /**
   * Check if a tool is registered.
   *
   * @param {string} name - Tool name
   * @returns {boolean}
   */
  has(name) {
    return this.#tools.has(name);
  }

  /**
   * Export all tool definitions as a JSON-serializable object.
   * Handler functions are excluded (they can't be serialized).
   *
   * @returns {object} Serializable tool definitions
   */
  export() {
    const tools = {};
    for (const [name, tool] of this.#tools) {
      tools[name] = {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        tags: tool.tags,
        version: tool.version,
      };
    }
    return { version: '1.0.0', exportedAt: new Date().toISOString(), tools };
  }

  /**
   * Import tool definitions from a JSON object.
   * Tools are registered with a no-op handler — replace with real handlers.
   *
   * @param {object} data - Exported tool definitions
   * @param {Function} [defaultHandler] - Default handler for imported tools
   * @returns {number} Number of tools imported
   */
  import(data, defaultHandler) {
    if (!data?.tools || typeof data.tools !== 'object') {
      throw new Error('Invalid import data: missing "tools" object');
    }

    const noop = defaultHandler || ((args) => {
      throw new Error(`Tool imported without handler — replace with a real implementation`);
    });

    let count = 0;
    for (const [name, def] of Object.entries(data.tools)) {
      if (!this.has(name)) {
        this.register(name, noop, {
          description: def.description,
          parameters: def.parameters,
          tags: def.tags,
          version: def.version,
        });
        count++;
      }
    }
    return count;
  }

  /**
   * Get all unique tags across registered tools.
   *
   * @returns {string[]} Sorted array of unique tags
   */
  getTags() {
    const tags = new Set();
    for (const tool of this.#tools.values()) {
      tool.tags.forEach(t => tags.add(t));
    }
    return Array.from(tags).sort();
  }

  /**
   * Iterator interface — yields tool definitions.
   */
  [Symbol.iterator]() {
    return this.#tools.values();
  }
}
