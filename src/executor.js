/**
 * hermes-tools/src/executor.js
 * Tool execution engine with timeouts, retries, parallel execution, and metrics.
 *
 * Provides sandboxed execution of tools with comprehensive error handling,
 * exponential backoff retry logic, and execution metrics collection.
 *
 * Zero dependencies — pure ESM.
 */

/**
 * @typedef {object} ExecutionResult
 * @property {*} result - Return value of the tool
 * @property {number} duration - Execution time in ms
 * @property {string|null} error - Error message if failed
 * @property {number} attempts - Number of attempts made
 * @property {string} tool - Tool name
 */

/**
 * @typedef {object} ExecutionOptions
 * @property {number} [timeout=30000] - Timeout in ms
 * @property {number} [retries=0] - Number of retry attempts
 * @property {number} [backoffMs=1000] - Base backoff between retries in ms
 * @property {boolean} [throwOnError=false] - Throw instead of returning error
 */

/**
 * Create an executor bound to a tool registry.
 *
 * @param {import('./registry.js').ToolRegistry} registry - The tool registry
 * @returns {object} Executor API
 */
export function createExecutor(registry) {
  // Execution log for metrics
  const log = [];

  /**
   * Execute a single tool by name.
   *
   * @param {string} toolName - Name of the tool to execute
   * @param {object} args - Arguments to pass to the tool
   * @param {ExecutionOptions} [options] - Execution options
   * @returns {Promise<ExecutionResult>} Execution result
   */
  async function execute(toolName, args = {}, options = {}) {
    const {
      timeout = 30000,
      retries = 0,
      backoffMs = 1000,
      throwOnError = false,
    } = options;

    const tool = registry.getFull(toolName);
    if (!tool) {
      const error = `Tool "${toolName}" not found in registry`;
      if (throwOnError) throw new Error(error);
      return { result: null, duration: 0, error, attempts: 0, tool: toolName };
    }

    let lastError = null;
    const startTime = performance.now();

    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      try {
        // Execute with timeout
        const result = await executeWithTimeout(tool.handler, args, timeout);
        const duration = performance.now() - startTime;

        const entry = { tool: toolName, duration, attempts: attempt, error: null, timestamp: Date.now() };
        log.push(entry);

        return { result, duration, error: null, attempts: attempt, tool: toolName };
      } catch (err) {
        lastError = err.message || String(err);

        // If we have retries left, wait with exponential backoff
        if (attempt <= retries) {
          const delay = backoffMs * Math.pow(2, attempt - 1);
          await sleep(delay);
        }
      }
    }

    const duration = performance.now() - startTime;
    const entry = { tool: toolName, duration, attempts: retries + 1, error: lastError, timestamp: Date.now() };
    log.push(entry);

    if (throwOnError) {
      throw new Error(`Tool "${toolName}" failed after ${retries + 1} attempts: ${lastError}`);
    }

    return { result: null, duration, error: lastError, attempts: retries + 1, tool: toolName };
  }

  /**
   * Execute multiple tools in parallel.
   *
   * @param {Array<{ name: string, args: object, options?: ExecutionOptions }>} calls
   * @returns {Promise<ExecutionResult[]>} Array of results
   */
  async function executeParallel(calls) {
    if (!Array.isArray(calls) || calls.length === 0) {
      return [];
    }

    return Promise.all(
      calls.map(({ name, args, options }) => execute(name, args, options))
    );
  }

  /**
   * Execute multiple tools sequentially.
   *
   * @param {Array<{ name: string, args: object, options?: ExecutionOptions }>} calls
   * @returns {Promise<ExecutionResult[]>} Array of results
   */
  async function executeSequential(calls) {
    const results = [];
    for (const { name, args, options } of calls) {
      results.push(await execute(name, args, options));
    }
    return results;
  }

  /**
   * Get execution metrics.
   *
   * @returns {object} Metrics summary
   */
  function getMetrics() {
    if (log.length === 0) {
      return { totalExecutions: 0, successRate: 0, avgDuration: 0 };
    }

    const successes = log.filter(e => !e.error).length;
    const totalDuration = log.reduce((sum, e) => sum + e.duration, 0);

    return {
      totalExecutions: log.length,
      successes,
      failures: log.length - successes,
      successRate: (successes / log.length) * 100,
      avgDuration: totalDuration / log.length,
      recentErrors: log.filter(e => e.error).slice(-5),
    };
  }

  /**
   * Clear execution log.
   */
  function clearLog() {
    log.length = 0;
  }

  return { execute, executeParallel, executeSequential, getMetrics, clearLog };
}

// ─── Internal helpers ───────────────────────────────────────────────

/**
 * Execute a function with a timeout.
 *
 * @param {Function} fn - Async function to execute
 * @param {object} args - Arguments
 * @param {number} timeoutMs - Timeout in ms
 * @returns {Promise<*>} Result
 */
function executeWithTimeout(fn, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Tool execution timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    // Run the handler — sandbox in try/catch
    Promise.resolve()
      .then(() => fn(args))
      .then(result => {
        clearTimeout(timer);
        resolve(result);
      })
      .catch(err => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Sleep for a given duration.
 *
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
