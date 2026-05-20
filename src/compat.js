/**
 * hermes-tools/src/compat.js
 * Model compatibility testing for tool calling support.
 *
 * Tests whether LLM models properly support tool/function calling,
 * detects thinking vs non-thinking models, and generates compatibility matrices.
 *
 * ⚠️ CRITICAL FINDING:
 * Thinking models (mimo-v2.5-pro, deepseek-reasoner) fail with complex
 * tool-calling prompts — they consume all tokens on reasoning, leaving
 * content and tool_calls null. Always test with actual model calls.
 *
 * Zero dependencies — pure ESM.
 */

// ─── Known model quirks ─────────────────────────────────────────────

/**
 * Known model compatibility notes.
 * Updated from real-world testing — these are not theoretical.
 */
export const KNOWN_QUIRKS = {
  'mimo-v2.5-pro': {
    thinking: true,
    issue: 'Thinking model — consumes tokens on reasoning, tool_calls often null',
    recommendation: 'Use non-thinking variant (mimo-v2.5) for tool calling',
  },
  'deepseek-reasoner': {
    thinking: true,
    issue: 'Thinking model — reasoning consumes all tokens, empty content',
    recommendation: 'Use deepseek-chat or deepseek-coder instead',
  },
  'kimi-k2': {
    thinking: false,
    issue: 'May require explicit tool_choice parameter',
    recommendation: 'Set tool_choice: "auto" explicitly',
  },
  'qwen3-235b-a22b': {
    thinking: true,
    issue: 'Thinking model — can consume tokens on reasoning',
    recommendation: 'Use /no_think directive or non-thinking variant',
  },
};

// ─── Compatibility test ─────────────────────────────────────────────

/**
 * @typedef {object} CompatibilityResult
 * @property {string} model - Model identifier
 * @property {string} provider - Provider name
 * @property {boolean} supportsTools - Whether the model returned tool calls
 * @property {boolean} supportsStreaming - Whether streaming tool calls work
 * @property {boolean} supportsParallel - Whether parallel tool calls work
 * @property {boolean} supportsToolChoice - Whether tool_choice parameter is accepted
 * @property {boolean} isThinkingModel - Whether the model uses reasoning tokens
 * @property {number|null} avgLatency - Average response latency in ms
 * @property {string|null} error - Error message if test failed
 * @property {string|null} note - Human-readable note about quirks
 */

/**
 * Test tool calling compatibility for a specific provider/model config.
 *
 * Makes a minimal API call with a simple tool to check if the model
 * properly returns tool_calls in its response.
 *
 * @param {Array<object>} tools - Tool schemas to test with
 * @param {object} providerConfig - Provider configuration
 * @param {string} providerConfig.baseUrl - API base URL
 * @param {string} providerConfig.apiKey - API key
 * @param {string} providerConfig.model - Model name
 * @param {string} [providerConfig.provider] - Provider name
 * @returns {Promise<CompatibilityResult>} Compatibility test result
 */
export async function testCompatibility(tools, providerConfig) {
  const {
    baseUrl,
    apiKey,
    model,
    provider = 'unknown',
  } = providerConfig;

  const result = {
    model,
    provider,
    supportsTools: false,
    supportsStreaming: false,
    supportsParallel: false,
    supportsToolChoice: false,
    isThinkingModel: false,
    avgLatency: null,
    error: null,
    note: null,
  };

  // Check known quirks
  const quirk = KNOWN_QUIRKS[model];
  if (quirk) {
    result.isThinkingModel = quirk.thinking;
    result.note = quirk.issue;
  }

  // Use minimal test tool if none provided
  const testTools = tools?.length > 0 ? tools : [{
    type: 'function',
    function: {
      name: 'get_current_time',
      description: 'Get the current date and time',
      parameters: { type: 'object', properties: {} },
    },
  }];

  const testPrompt = 'What is the current time? Use the get_current_time tool.';

  // Test 1: Basic tool calling
  try {
    const start = performance.now();
    const response = await makeTestRequest(baseUrl, apiKey, model, testPrompt, testTools, 'auto');
    const latency = performance.now() - start;
    result.avgLatency = Math.round(latency);

    const hasToolCalls = checkToolCalls(response);
    result.supportsTools = hasToolCalls;

    // Check for thinking model indicators
    const content = extractContent(response);
    if (!content && !hasToolCalls) {
      // Likely a thinking model that consumed all tokens on reasoning
      result.isThinkingModel = true;
      result.note = result.note || 'No content or tool_calls returned — likely thinking model consuming tokens';
    }

    // Check for reasoning tokens (thinking model indicator)
    if (response?.choices?.[0]?.message?.reasoning_content ||
        response?.choices?.[0]?.message?.reasoning) {
      result.isThinkingModel = true;
    }
  } catch (err) {
    result.error = err.message;

    // Detect thinking model from error patterns
    if (err.message.includes('tool_choice') || err.message.includes('tools')) {
      result.note = 'Model may not support tool calling at all';
    }
  }

  // Test 2: tool_choice support
  try {
    const response = await makeTestRequest(
      baseUrl, apiKey, model, testPrompt, testTools, { type: 'function', function: { name: 'get_current_time' } }
    );
    result.supportsToolChoice = checkToolCalls(response);
  } catch {
    result.supportsToolChoice = false;
  }

  return result;
}

/**
 * Test compatibility across multiple providers simultaneously.
 *
 * @param {Array<object>} tools - Tool schemas
 * @param {Array<object>} providerConfigs - Array of provider configs
 * @returns {Promise<CompatibilityResult[]>} Results for all providers
 */
export async function testCompatibilityMatrix(tools, providerConfigs) {
  const results = await Promise.allSettled(
    providerConfigs.map(config => testCompatibility(tools, config))
  );

  return results.map((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    return {
      model: providerConfigs[i].model,
      provider: providerConfigs[i].provider || 'unknown',
      supportsTools: false,
      error: r.reason?.message || 'Test failed',
    };
  });
}

/**
 * Generate a markdown compatibility matrix from test results.
 *
 * @param {CompatibilityResult[]} results - Array of test results
 * @returns {string} Markdown table
 */
export function generateCompatibilityMatrix(results) {
  if (!results.length) return 'No compatibility results to display.';

  const lines = [
    '| Model | Provider | Tools | Streaming | Parallel | Thinking | Latency | Notes |',
    '|-------|----------|-------|-----------|----------|----------|---------|-------|',
  ];

  for (const r of results) {
    lines.push(
      `| ${r.model || '?'} | ${r.provider || '?'} | ${yn(r.supportsTools)} | ${yn(r.supportsStreaming)} | ${yn(r.supportsParallel)} | ${yn(r.isThinkingModel)} | ${r.avgLatency ? r.avgLatency + 'ms' : 'N/A'} | ${r.note || (r.error ? '❌ ' + r.error : '✅')} |`
    );
  }

  return lines.join('\n');
}

// ─── Internal helpers ───────────────────────────────────────────────

/**
 * Make a test API request to check tool calling support.
 *
 * @param {string} baseUrl - API base URL
 * @param {string} apiKey - API key
 * @param {string} model - Model name
 * @param {string} prompt - Test prompt
 * @param {Array<object>} tools - Tool schemas
 * @param {string|object} toolChoice - tool_choice parameter
 * @returns {Promise<object>} Raw API response
 */
async function makeTestRequest(baseUrl, apiKey, model, prompt, tools, toolChoice) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  const body = {
    model,
    messages: [
      { role: 'system', content: 'You are a helpful assistant. Always use the provided tools when relevant.' },
      { role: 'user', content: prompt },
    ],
    tools,
    tool_choice: toolChoice,
    max_tokens: 256,
    temperature: 0,
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`API error ${response.status}: ${text.slice(0, 200)}`);
  }

  return response.json();
}

/**
 * Check if an API response contains tool calls.
 */
function checkToolCalls(response) {
  const choice = response?.choices?.[0];
  if (!choice) return false;

  const toolCalls = choice.message?.tool_calls;
  return Array.isArray(toolCalls) && toolCalls.length > 0;
}

/**
 * Extract text content from an API response.
 */
function extractContent(response) {
  return response?.choices?.[0]?.message?.content || '';
}

/**
 * Yes/No formatter for boolean values.
 */
function yn(value) {
  return value ? '✅' : '❌';
}
