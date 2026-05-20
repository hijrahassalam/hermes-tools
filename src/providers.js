/**
 * hermes-tools/src/providers.js
 * Provider abstraction with presets, rate limiting, and failover.
 *
 * Wraps OpenAI-compatible APIs with provider-specific configuration,
 * rate limiting, and automatic failover between providers.
 *
 * ⚠️ KNOWN PRESETS (from production testing):
 * - xiaomi (MiMo models)
 * - openrouter (multi-model aggregator)
 * - deepseek (reasoning models)
 * - minimax (MiniMax models)
 * - opencode (coding-focused models)
 *
 * Zero dependencies — pure ESM.
 */

// ─── Provider presets ───────────────────────────────────────────────

/**
 * Known provider configurations.
 * These match real production endpoints — update as needed.
 */
export const PROVIDER_PRESETS = {
  xiaomi: {
    name: 'xiaomi',
    baseUrl: 'https://api.xiaomi.com/v1',
    defaultModel: 'mimo-v2.5-pro',
    models: ['mimo-v2.5-pro', 'mimo-v2.5', 'mimo-v2-flash'],
    rateLimit: { rpm: 60, tpm: 100000 },
  },
  openrouter: {
    name: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    models: [
      'anthropic/claude-sonnet-4',
      'google/gemini-2.5-flash-preview',
      'qwen/qwen3-235b-a22b',
      'deepseek/deepseek-chat-v3-0324',
      'moonshotai/kimi-k2',
    ],
    rateLimit: { rpm: 200, tpm: 400000 },
  },
  deepseek: {
    name: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-coder', 'deepseek-reasoner'],
    rateLimit: { rpm: 60, tpm: 100000 },
  },
  minimax: {
    name: 'minimax',
    baseUrl: 'https://api.minimax.chat/v1',
    defaultModel: 'MiniMax-Text-01',
    models: ['MiniMax-Text-01', 'abab6.5-chat'],
    rateLimit: { rpm: 60, tpm: 100000 },
  },
  opencode: {
    name: 'opencode',
    baseUrl: 'https://opencode.ai/v1',
    defaultModel: 'opencode-1',
    models: ['opencode-1'],
    rateLimit: { rpm: 60, tpm: 100000 },
  },
};

// ─── Rate limiter ───────────────────────────────────────────────────

/**
 * Simple token-bucket rate limiter per provider.
 *
 * @param {object} limits - { rpm, tpm }
 * @returns {object} Rate limiter API
 */
function createRateLimiter(limits = {}) {
  const { rpm = 60, tpm = 100000 } = limits;

  const requestTimestamps = [];
  let tokenCount = 0;

  return {
    /**
     * Wait until we're within rate limits.
     * @returns {Promise<void>}
     */
    async throttle() {
      const now = Date.now();
      const windowMs = 60_000; // 1 minute window

      // Remove timestamps outside the window
      while (requestTimestamps.length > 0 && requestTimestamps[0] < now - windowMs) {
        requestTimestamps.shift();
      }

      // If at RPM limit, wait until oldest request expires
      if (requestTimestamps.length >= rpm) {
        const waitMs = requestTimestamps[0] + windowMs - now + 100;
        if (waitMs > 0) {
          await new Promise(r => setTimeout(r, waitMs));
        }
      }

      requestTimestamps.push(Date.now());
    },

    /**
     * Report token usage.
     * @param {number} tokens - Tokens used
     */
    reportTokens(tokens) {
      tokenCount += tokens;
    },

    /**
     * Get current state.
     */
    getStatus() {
      return {
        requestsInWindow: requestTimestamps.length,
        rpmLimit: rpm,
        tokensUsed: tokenCount,
        tpmLimit: tpm,
      };
    },
  };
}

// ─── Provider client ────────────────────────────────────────────────

/**
 * Create a provider client for making LLM API calls.
 *
 * @param {object} config - Provider configuration
 * @param {string} config.baseUrl - API base URL
 * @param {string} config.apiKey - API key
 * @param {string} [config.model] - Default model
 * @param {string} [config.name] - Provider name
 * @param {object} [config.rateLimit] - Rate limit config
 * @returns {object} Provider client API
 */
export function createProvider(config) {
  const {
    baseUrl,
    apiKey,
    model,
    name = 'custom',
    rateLimit,
  } = config;

  if (!baseUrl) throw new Error('Provider config requires baseUrl');
  if (!apiKey) throw new Error('Provider config requires apiKey');

  const limiter = createRateLimiter(rateLimit);
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  /**
   * Make a chat completion request.
   *
   * @param {object} params - Request parameters
   * @param {Array<object>} params.messages - Conversation messages
   * @param {Array<object>} [params.tools] - Tool schemas
   * @param {string} [params.model] - Override default model
   * @param {number} [params.max_tokens] - Max response tokens
   * @param {number} [params.temperature] - Sampling temperature
   * @param {object} [params.tool_choice] - Tool choice directive
   * @returns {Promise<object>} Raw API response
   */
  async function chatCompletion(params) {
    await limiter.throttle();

    const body = {
      model: params.model || model,
      messages: params.messages,
      ...(params.tools && { tools: params.tools }),
      ...(params.tool_choice !== undefined && { tool_choice: params.tool_choice }),
      ...(params.max_tokens !== undefined && { max_tokens: params.max_tokens }),
      ...(params.temperature !== undefined && { temperature: params.temperature }),
    };

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        ...(name === 'openrouter' && {
          'HTTP-Referer': 'https://github.com/hermes-tools',
          'X-Title': 'hermes-tools',
        }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`[${name}] API error ${response.status}: ${text.slice(0, 300)}`);
    }

    const data = await response.json();

    // Report token usage
    if (data.usage) {
      limiter.reportTokens(data.usage.total_tokens || 0);
    }

    return data;
  }

  return {
    name,
    baseUrl,
    model: model || 'unknown',
    chatCompletion,
    getRateLimitStatus: () => limiter.getStatus(),
  };
}

// ─── Multi-provider with failover ───────────────────────────────────

/**
 * Create a multi-provider client with automatic failover.
 *
 * Tries providers in order — if one fails, moves to the next.
 *
 * @param {Array<object>} providerConfigs - Array of provider configs
 * @returns {object} Multi-provider client
 */
export function createFailoverClient(providerConfigs) {
  if (!Array.isArray(providerConfigs) || providerConfigs.length === 0) {
    throw new Error('createFailoverClient requires at least one provider config');
  }

  const providers = providerConfigs.map(config => {
    // Apply preset if name matches
    const preset = PROVIDER_PRESETS[config.name] || {};
    return createProvider({ ...preset, ...config });
  });

  /**
   * Make a chat completion request with failover.
   *
   * @param {object} params - Request parameters
   * @returns {Promise<object>} API response from first successful provider
   */
  async function chatCompletion(params) {
    const errors = [];

    for (const provider of providers) {
      try {
        return await provider.chatCompletion(params);
      } catch (err) {
        errors.push({ provider: provider.name, error: err.message });
        // Continue to next provider
      }
    }

    throw new Error(
      `All providers failed:\n${errors.map(e => `  ${e.provider}: ${e.error}`).join('\n')}`
    );
  }

  return {
    providers: providers.map(p => ({ name: p.name, model: p.model })),
    chatCompletion,
    getStatus: () => providers.map(p => ({
      name: p.name,
      model: p.model,
      rateLimit: p.getRateLimitStatus(),
    })),
  };
}

// ─── Preset helpers ─────────────────────────────────────────────────

/**
 * Get a provider config from a preset name.
 *
 * @param {string} presetName - Preset name (e.g., "openrouter")
 * @param {object} overrides - Override fields (e.g., { apiKey })
 * @returns {object} Provider configuration
 */
export function getPreset(presetName, overrides = {}) {
  const preset = PROVIDER_PRESETS[presetName];
  if (!preset) {
    const available = Object.keys(PROVIDER_PRESETS).join(', ');
    throw new Error(`Unknown provider preset "${presetName}". Available: ${available}`);
  }
  return { ...preset, ...overrides };
}

/**
 * List all available provider presets.
 *
 * @returns {object} Preset names and their configs
 */
export function listPresets() {
  return Object.fromEntries(
    Object.entries(PROVIDER_PRESETS).map(([name, config]) => [
      name,
      { baseUrl: config.baseUrl, defaultModel: config.defaultModel, models: config.models },
    ])
  );
}
