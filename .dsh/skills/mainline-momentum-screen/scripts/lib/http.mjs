/**
 * 带超时、退避重试和并发上限的 HTTP 小工具。
 *
 * 全项目的网络访问都必须经过这里：数据源（新浪 / 东财）会限频，
 * 裸 fetch 一次失败就会让整轮筛选失败。
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 会被重试的错误：5xx、429、超时、连接层错误。 */
class RetryableError extends Error {}

/**
 * 拉取并解析 JSON。
 *
 * @param {string} url
 * @param {object} [opts]
 * @param {Record<string,string>} [opts.headers]
 * @param {number} [opts.retries] 失败后的额外重试次数
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.backoffMs] 指数退避的基数
 * @param {typeof fetch} [opts.fetchImpl]
 * @returns {Promise<any>}
 */
export async function getJson(url, opts = {}) {
  const {
    headers = {},
    retries = 3,
    timeoutMs = 12000,
    backoffMs = 300,
    fetchImpl = globalThis.fetch,
  } = opts;

  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.status === 429 || response.status >= 500) {
        throw new RetryableError(`HTTP ${response.status}`);
      }
      if (!response.ok) {
        // 4xx 是请求本身的问题，重试没有意义。
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof RetryableError ||
        error.name === 'AbortError' ||
        error.name === 'TimeoutError' ||
        error instanceof TypeError;

      if (!retryable || attempt === retries) break;
      await sleep(backoffMs * 2 ** attempt);
    }
  }

  throw lastError;
}

/**
 * 带并发上限的 map，结果顺序与输入一致。
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  };

  const size = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
