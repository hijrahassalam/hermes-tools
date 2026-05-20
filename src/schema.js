/**
 * hermes-tools/src/schema.js
 * Tool schema generation and format conversion.
 *
 * Generates OpenAI-compatible JSON schemas from tool definitions,
 * auto-infers parameter types from JS function signatures, and
 * converts between provider-specific formats.
 *
 * Zero dependencies — pure ESM.
 */

// ─── Valid JSON Schema types ────────────────────────────────────────
const VALID_TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'];

// ─── Generate OpenAI-compatible function schema ─────────────────────

/**
 * Generate an OpenAI-compatible function tool schema.
 *
 * @param {string} name - Tool/function name
 * @param {string} description - What the tool does
 * @param {object} parameters - JSON Schema for parameters
 * @returns {object} OpenAI function tool definition
 */
export function generateSchema(name, description, parameters) {
  if (!name || typeof name !== 'string') {
    throw new Error('generateSchema: name must be a non-empty string');
  }
  if (!description || typeof description !== 'string') {
    throw new Error('generateSchema: description must be a non-empty string');
  }

  // Ensure parameters is valid JSON Schema
  const params = parameters || { type: 'object', properties: {} };
  if (!params.type) params.type = 'object';

  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: params,
    },
  };
}

// ─── Auto-infer schema from a JS function ───────────────────────────

/**
 * Infer a JSON Schema from a JavaScript function's signature and JSDoc.
 *
 * Parses parameter names from the function source, defaults to string type.
 * Honors @param {type} JSDoc annotations when present.
 *
 * @param {Function} fn - The function to introspect
 * @returns {object} OpenAI-compatible tool definition
 */
export function inferSchema(fn) {
  if (typeof fn !== 'function') {
    throw new Error('inferSchema: argument must be a function');
  }

  const name = fn.name || 'anonymous';
  const source = fn.toString();

  // Extract parameter names from function signature
  const paramMatch = source.match(/^(?:async\s+)?(?:function\s+)?(?:\w+\s*)?\(([^)]*)\)/);
  const arrowMatch = source.match(/^(?:async\s+)?(?:\(([^)]*)\)|([^,=\s]+))\s*=>/);

  let paramNames = [];
  const rawParams = paramMatch?.[1] || arrowMatch?.[1] || arrowMatch?.[2] || '';
  if (rawParams.trim()) {
    paramNames = rawParams.split(',').map(p => {
      // Strip defaults, destructuring, type annotations
      const name = p.trim().split('=')[0].trim().split(':')[0].trim();
      // Handle destructuring: { a, b } → unnamed object
      if (name.startsWith('{')) return 'options';
      if (name.startsWith('[')) return 'args';
      return name.replace(/[^a-zA-Z0-9_]/g, '');
    }).filter(Boolean);
  }

  // Extract JSDoc description
  const jsdocMatch = source.match(/\/\*\*\s*([\s\S]*?)\s*\*\//);
  let description = `Tool function: ${name}`;
  const paramTypes = {};

  if (jsdocMatch) {
    const jsdoc = jsdocMatch[1];
    // First line = description
    const descLine = jsdoc.split('\n')[0]?.replace(/^\s*\*\s*/, '').trim();
    if (descLine) description = descLine;

    // Parse @param annotations
    const paramRegex = /@param\s+\{(\w+)\}\s+(\w+)/g;
    let match;
    while ((match = paramRegex.exec(jsdoc)) !== null) {
      const jsType = match[1].toLowerCase();
      const paramName = match[2];
      // Map JS types to JSON Schema types
      const typeMap = {
        string: 'string', str: 'string',
        number: 'number', num: 'number',
        integer: 'integer', int: 'integer',
        boolean: 'boolean', bool: 'boolean',
        array: 'array', arr: 'array',
        object: 'object', obj: 'object',
      };
      paramTypes[paramName] = typeMap[jsType] || 'string';
    }
  }

  // Build parameters schema
  const properties = {};
  const required = [];

  for (const pName of paramNames) {
    const type = paramTypes[pName] || 'string';
    properties[pName] = { type };
    // Parameters without defaults are required (heuristic)
    const paramWithDefault = rawParams.match(new RegExp(`${pName}\\s*=`, 'i'));
    if (!paramWithDefault) {
      required.push(pName);
    }
  }

  const parameters = {
    type: 'object',
    properties,
  };
  if (required.length > 0) {
    parameters.required = required;
  }

  return generateSchema(name, description, parameters);
}

// ─── Schema validation ──────────────────────────────────────────────

/**
 * Validate a tool schema for correctness.
 *
 * Checks required fields, type values, and structural integrity.
 *
 * @param {object} schema - Tool schema to validate
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateSchema(schema) {
  const errors = [];

  if (!schema || typeof schema !== 'object') {
    return { valid: false, errors: ['Schema must be an object'] };
  }

  // Check wrapper
  if (schema.type !== 'function') {
    errors.push('Schema type must be "function"');
  }
  if (!schema.function || typeof schema.function !== 'object') {
    errors.push('Schema must have a "function" object');
    return { valid: false, errors };
  }

  const fn = schema.function;

  // Check function name
  if (!fn.name || typeof fn.name !== 'string') {
    errors.push('Function name is required and must be a string');
  } else if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(fn.name)) {
    errors.push(`Function name "${fn.name}" is not a valid identifier`);
  }

  // Check description
  if (!fn.description || typeof fn.description !== 'string') {
    errors.push('Function description is required');
  }

  // Check parameters
  if (fn.parameters) {
    if (typeof fn.parameters !== 'object') {
      errors.push('Parameters must be an object');
    } else {
      // Validate type field
      if (fn.parameters.type && !VALID_TYPES.includes(fn.parameters.type)) {
        errors.push(`Invalid parameter type: "${fn.parameters.type}"`);
      }

      // Validate properties
      if (fn.parameters.properties) {
        for (const [key, prop] of Object.entries(fn.parameters.properties)) {
          if (prop.type && !VALID_TYPES.includes(prop.type)) {
            errors.push(`Property "${key}" has invalid type: "${prop.type}"`);
          }
          if (prop.type === 'array' && !prop.items) {
            errors.push(`Array property "${key}" should have "items" definition`);
          }
        }
      }

      // Validate required fields exist in properties
      if (fn.parameters.required && fn.parameters.properties) {
        for (const req of fn.parameters.required) {
          if (!fn.parameters.properties[req]) {
            errors.push(`Required field "${req}" not found in properties`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

// ─── Format converters ──────────────────────────────────────────────

/**
 * Convert tool definitions to OpenAI tools array format.
 *
 * @param {Array<object>} tools - Array of tool definitions
 * @returns {Array<object>} OpenAI-compatible tools array
 */
export function toOpenAIFormat(tools) {
  if (!Array.isArray(tools)) {
    throw new Error('toOpenAIFormat: tools must be an array');
  }

  return tools.map(tool => {
    // Already in OpenAI format
    if (tool.type === 'function' && tool.function) {
      return tool;
    }

    return generateSchema(
      tool.name,
      tool.description || '',
      tool.parameters || { type: 'object', properties: {} }
    );
  });
}

/**
 * Convert tool definitions to Anthropic tool_use format.
 *
 * Anthropic uses a flat schema without the "function" wrapper,
 * and expects "input_schema" instead of "parameters".
 *
 * @param {Array<object>} tools - Array of tool definitions
 * @returns {Array<object>} Anthropic-compatible tools array
 */
export function toAnthropicFormat(tools) {
  if (!Array.isArray(tools)) {
    throw new Error('toAnthropicFormat: tools must be an array');
  }

  return tools.map(tool => {
    // Extract inner function data
    const fn = tool.function || tool;
    const params = fn.parameters || tool.parameters || { type: 'object', properties: {} };

    return {
      name: fn.name || tool.name,
      description: fn.description || tool.description || '',
      input_schema: params,
    };
  });
}

/**
 * Convert tool definitions to a generic format for custom providers.
 *
 * Returns a simple { name, description, parameters } structure
 * that can be adapted to any provider's API.
 *
 * @param {Array<object>} tools - Array of tool definitions
 * @returns {Array<object>} Generic tool definitions
 */
export function toGenericFormat(tools) {
  if (!Array.isArray(tools)) {
    throw new Error('toGenericFormat: tools must be an array');
  }

  return tools.map(tool => {
    const fn = tool.function || tool;
    return {
      name: fn.name || tool.name,
      description: fn.description || tool.description || '',
      parameters: fn.parameters || tool.parameters || { type: 'object', properties: {} },
    };
  });
}
