/**
 * hermes-tools/src/response.js
 * Response parsing and agent loop for tool calling.
 *
 * Parses tool calls from LLM responses across different providers,
 * handles the full agent loop (LLM → tool calls → execute → repeat),
 * and formats tool results back into messages.
 *
 * ⚠️ CRITICAL: Thinking models (mimo-v2.5-pro, deepseek-reasoner) often
 * return null content AND null tool_calls — they consume all tokens on
 * internal reasoning. The agent loop detects this and stops gracefully.
 *
 * Zero dependencies — pure ESM.
 */

// ─── Parse tool calls from LLM responses ────────────────────────────

/**
 * Parse tool calls from an LLM response, supporting multiple formats.
 *
 * Handles:
 * - OpenAI format: choices[0].message.tool_calls
 * - Anthropic format: content blocks with type "tool_use"
 * - Generic format: any response with a tool_calls-like array
 *
 * @param {object} llmResponse - Raw LLM API response
 * @returns {Array<{ name: string, arguments: object, id: string }>} Parsed tool calls
 */
export function parseToolCalls(llmResponse) {
  if (!llmResponse) return [];

  // ── OpenAI format ──
  const choice = llmResponse.choices?.[0];
  if (choice?.message?.tool_calls) {
    return choice.message.tool_calls.map(tc => ({
      name: tc.function?.name || tc.name || 'unknown',
      arguments: parseArgs(tc.function?.arguments || tc.arguments || '{}'),
      id: tc.id || generateId(),
    }));
  }

  // ── Anthropic format ──
  if (Array.isArray(llmResponse.content)) {
    return llmResponse.content
      .filter(block => block.type === 'tool_use')
      .map(block => ({
        name: block.name || 'unknown',
        arguments: block.input || {},
        id: block.id || generateId(),
      }));
  }

  // ── Generic format (some providers nest differently) ──
  if (llmResponse.tool_calls) {
    return llmResponse.tool_calls.map(tc => ({
      name: tc.function?.name || tc.name || 'unknown',
      arguments: parseArgs(tc.function?.arguments || tc.arguments || '{}'),
      id: tc.id || generateId(),
    }));
  }

  return [];
}

/**
 * Format a tool result into a message for the LLM.
 *
 * Returns the correct message format for the next turn in the conversation.
 * Supports OpenAI format (tool role message) and can be adapted for others.
 *
 * @param {string} toolCallId - The ID of the tool call this responds to
 * @param {*} result - The tool's return value
 * @returns {object} Formatted message for LLM
 */
export function formatToolResult(toolCallId, result) {
  const content = typeof result === 'string' ? result : JSON.stringify(result);

  return {
    role: 'tool',
    tool_call_id: toolCallId,
    content,
  };
}

/**
 * Format an assistant message with tool calls for the conversation.
 *
 * @param {Array<object>} toolCalls - Parsed tool calls
 * @param {string} [content] - Optional text content
 * @returns {object} Assistant message with tool_calls
 */
export function formatAssistantWithToolCalls(toolCalls, content = null) {
  return {
    role: 'assistant',
    content,
    tool_calls: toolCalls.map(tc => ({
      id: tc.id,
      type: 'function',
      function: {
        name: tc.name,
        arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments),
      },
    })),
  };
}

// ─── Agent loop ─────────────────────────────────────────────────────

/**
 * @typedef {object} ToolLoopOptions
 * @property {number} [maxSteps=10] - Maximum LLM calls before stopping
 * @property {Function} onToolCall - Called before each tool execution: (name, args) => void
 * @property {Function} onResponse - Called after each LLM response: (content, toolCalls) => void
 * @property {boolean} [throwOnError=false] - Whether to throw on tool errors
 */

/**
 * Run an agent loop: send messages to LLM, execute tool calls, repeat.
 *
 * This is the core agentic loop — the LLM calls tools, we execute them,
 * feed results back, and repeat until the LLM stops calling tools or
 * we hit the step limit.
 *
 * @param {Function} callLLM - async (messages, tools) => LLM response
 * @param {Function} executeTool - async (name, args) => result
 * @param {Array<object>} messages - Initial conversation messages
 * @param {Array<object>} tools - Tool schemas for the LLM
 * @param {ToolLoopOptions} [options] - Loop options
 * @returns {Promise<{ messages: Array, finalContent: string, steps: number, toolCallsMade: number }>}
 */
export async function handleToolLoop(callLLM, executeTool, messages, tools, options = {}) {
  const {
    maxSteps = 10,
    onToolCall = () => {},
    onResponse = () => {},
    throwOnError = false,
  } = options;

  // Work on a copy so we don't mutate the caller's array
  const conversation = [...messages];
  let steps = 0;
  let toolCallsMade = 0;
  let finalContent = '';

  while (steps < maxSteps) {
    steps++;

    // Call the LLM
    const response = await callLLM(conversation, tools);
    const content = extractContent(response);
    const toolCalls = parseToolCalls(response);

    onResponse(content, toolCalls);

    // If no tool calls, we're done — the LLM gave a final answer
    if (toolCalls.length === 0) {
      finalContent = content || '';

      // Detect thinking model exhaustion
      if (!content && steps === 1) {
        finalContent = '[No response — model may be a thinking type that consumed all tokens on reasoning]';
      }

      break;
    }

    // Add assistant message with tool calls to conversation
    conversation.push(formatAssistantWithToolCalls(toolCalls, content));

    // Execute each tool call
    for (const tc of toolCalls) {
      onToolCall(tc.name, tc.arguments);
      toolCallsMade++;

      try {
        const result = await executeTool(tc.name, tc.arguments);
        conversation.push(formatToolResult(tc.id, result));
      } catch (err) {
        if (throwOnError) throw err;
        // Feed error back to LLM so it can recover
        conversation.push(formatToolResult(tc.id, { error: err.message }));
      }
    }
  }

  return { messages: conversation, finalContent, steps, toolCallsMade };
}

// ─── Internal helpers ───────────────────────────────────────────────

/**
 * Parse arguments that might be a JSON string or already an object.
 */
function parseArgs(args) {
  if (typeof args === 'string') {
    try {
      return JSON.parse(args);
    } catch {
      return { raw: args };
    }
  }
  return args || {};
}

/**
 * Extract text content from various response formats.
 */
function extractContent(response) {
  if (!response) return '';

  // OpenAI format
  const content = response.choices?.[0]?.message?.content;
  if (content) return content;

  // Anthropic format
  if (response.content && typeof response.content === 'string') {
    return response.content;
  }
  if (Array.isArray(response.content)) {
    return response.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('');
  }

  // Generic
  return response.content || response.text || '';
}

/**
 * Generate a unique ID for tool calls.
 */
function generateId() {
  return `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
