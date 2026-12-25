/**
 * The user's own LLM provider, shared by the AI review and the explanation.
 *
 * Two wire formats: OpenAI-compatible chat/completions (OpenAI, DeepSeek,
 * Qwen, Kimi, a local server...) and Anthropic's messages API. Not part of
 * `core/`: it uses `fetch`, and only runs once the user has supplied a key.
 * The key travels in a request header only, never in a body or a URL.
 */

export const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
export const DEFAULT_MODELS = { openai: "gpt-4o-mini", anthropic: "claude-haiku-5-5" };

/** A provider, a key, and for OpenAI-compatible an address and a model. */
export function hasProvider(llm) {
  if (!llm || !llm.apiKey) return false;
  if (llm.provider === "anthropic") return true;
  return Boolean(llm.baseUrl && llm.model);
}

/** `https://host/*` for the provider: the permission the options page requests. */
export function providerOrigin(llm) {
  try {
    return `${new URL(llm.provider === "anthropic" ? ANTHROPIC_URL : llm.baseUrl).origin}/*`;
  } catch {
    return "";
  }
}

// Models that take `output_config.effort`: Claude 5 and Sonnet/Opus 4.6+. Haiku 4.5
// and older answer it with a 400.
const CLAUDE_EFFORT = /^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|(?:opus|sonnet)-4-[6-9])/;

/**
 * Request settings for a model known to accept them; nothing for any other.
 * Both serve the card, which waits for the decision line (measured on a real
 * library, 19 related and 20 unrelated pages, 2026-12):
 * - Claude: effort "medium", Haiku 5.5's default, said out loud so models whose
 *   default is "high" don't think longer still. "low" was faster but often
 *   skipped thinking, and popped a chess course on a basketball page: 0-2
 *   false pops per run against none at "medium".
 * - DeepSeek samples at 1.0 by default, and the same page got a different
 *   decision run to run (false pops 0-1); at 0.3, none in six runs. Reasoning
 *   models (deepseek-reasoner, o-series, GPT-5) reject a non-default
 *   temperature, so only deepseek-chat gets one.
 */
function tuningFor(provider, model) {
  if (provider === "anthropic") return CLAUDE_EFFORT.test(model) ? { output_config: { effort: "medium" } } : {};
  return /^deepseek-chat$/.test(model) ? { temperature: 0.3 } : {};
}

/**
 * OpenAI deprecated `max_tokens` for `max_completion_tokens`, and its reasoning
 * models (o-series, GPT-5) answer `max_tokens` with a 400. Other services that
 * speak the same format (DeepSeek, Qwen, Kimi...) may only know `max_tokens`,
 * so the new name goes to OpenAI's own hosts and to those models only.
 */
function tokenField(baseUrl, model) {
  let host = "";
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    // not an address: decided by the model alone
  }
  const openai = host === "api.openai.com" || host.endsWith(".openai.azure.com");
  return openai || /^(?:o\d|gpt-5)/.test(model) ? "max_completion_tokens" : "max_tokens";
}

/** The HTTP request for one call, split out so tests can assert what is sent. */
export function requestFor(llm, { system, user, maxTokens, stream = false }) {
  const model = llm.model || DEFAULT_MODELS[llm.provider === "anthropic" ? "anthropic" : "openai"];
  const tuning = tuningFor(llm.provider, model);
  if (llm.provider === "anthropic") {
    return {
      url: ANTHROPIC_URL,
      headers: {
        "content-type": "application/json",
        "x-api-key": llm.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: {
        model,
        max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: [{ role: "user", content: user }],
        ...tuning,
        ...(stream ? { stream: true } : {}),
      },
    };
  }
  return {
    url: `${String(llm.baseUrl).replace(/\/+$/, "")}/chat/completions`,
    headers: { "content-type": "application/json", authorization: `Bearer ${llm.apiKey}` },
    body: {
      model,
      [tokenField(llm.baseUrl, model)]: maxTokens,
      messages: [
        ...(system ? [{ role: "system", content: system }] : []),
        { role: "user", content: user },
      ],
      ...tuning,
      ...(stream ? { stream: true } : {}),
    },
  };
}

/** The text of a whole (non-streamed) reply. */
export function textOf(llm, data) {
  if (llm.provider === "anthropic") {
    return (data.content || []).filter((b) => b && b.type === "text").map((b) => b.text).join("\n");
  }
  const message = data.choices && data.choices[0] && data.choices[0].message;
  return message ? String(message.content || "") : "";
}

/** One call, the whole reply at once. Throws on a timeout or a non-2xx answer. */
export async function complete(llm, { system, user, maxTokens, fetchImpl, timeoutMs }) {
  const request = requestFor(llm, { system, user, maxTokens });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return textOf(llm, await response.json());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The answer's text in one server-sent event, or "". Thinking is not answer:
 * DeepSeek-style `reasoning_content` and Anthropic thinking deltas are skipped.
 */
export function deltaOf(llm, data) {
  if (!data || typeof data !== "object") return "";
  if (llm.provider === "anthropic") {
    return data.type === "content_block_delta" && data.delta && data.delta.type === "text_delta"
      ? String(data.delta.text || "") : "";
  }
  const delta = data.choices && data.choices[0] && data.choices[0].delta;
  return delta && typeof delta.content === "string" ? delta.content : "";
}

/** Why a reply stopped, when the event says: "length" means the token budget ran out. */
function stopOf(llm, data) {
  if (llm.provider === "anthropic") {
    const reason = data.type === "message_delta" && data.delta && data.delta.stop_reason;
    return reason === "max_tokens" ? "length" : reason || "";
  }
  return (data.choices && data.choices[0] && data.choices[0].finish_reason) || "";
}

/**
 * One streamed call: yields the answer as it arrives. Throws on a non-2xx
 * answer, an error event, or when `signal` aborts (the caller's timeout). A
 * reply with no answer at all also throws: `EMPTY_LENGTH` when a reasoning
 * model thought through the whole budget, `EMPTY` otherwise.
 */
export async function* stream(llm, { system, user, maxTokens, fetchImpl, signal }) {
  const request = requestFor(llm, { system, user, maxTokens, stream: true });
  const response = await fetchImpl(request.url, {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(request.body),
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!response.body || !response.body.getReader) {
    // A server that ignored "stream": the whole reply, as one piece.
    const text = textOf(llm, await response.json());
    if (!text) throw new Error("EMPTY");
    yield text;
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let produced = false;
  let stop = "";
  // A caller that has heard enough stops iterating: let the provider go too,
  // so it stops generating (and billing) the rest.
  let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // Events end at a blank line; a partial one waits for the next read.
      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let data;
        try {
          data = JSON.parse(payload);
        } catch {
          continue;
        }
        if (data && data.type === "error") throw new Error(`provider error: ${data.error?.type || "unknown"}`);
        stop = stopOf(llm, data || {}) || stop;
        const text = deltaOf(llm, data);
        if (text) {
          produced = true;
          yield text;
        }
      }
      if (done) break;
    }
    finished = true;
  } finally {
    if (!finished) reader.cancel?.().catch(() => {});
  }
  if (!produced) throw new Error(stop === "length" ? "EMPTY_LENGTH" : "EMPTY");
}

/** One tiny call for the options page's 「测试一下」: resolves to a Chinese message. */
export async function testConnection(llm, {
  fetchImpl = globalThis.fetch.bind(globalThis), timeoutMs = 10_000,
} = {}) {
  try {
    const text = await complete(llm, {
      system: "", user: "Reply with the single word: ok", maxTokens: 300, fetchImpl, timeoutMs,
    });
    return text.trim()
      ? { ok: true, message: "连通了，可以用。" }
      : { ok: false, message: "连上了，但模型没有回答，换个模型试试。" };
  } catch (error) {
    if (error && error.name === "AbortError") return { ok: false, message: "等了 10 秒没有回应，检查地址或网络。" };
    const msg = String((error && error.message) || error);
    if (/HTTP 40[13]/.test(msg)) return { ok: false, message: "密钥被拒绝了，检查密钥是否填对、有没有这个模型的权限。" };
    if (/HTTP 404/.test(msg)) return { ok: false, message: "找不到这个地址或模型，检查地址和模型名。" };
    if (/HTTP 429/.test(msg)) return { ok: false, message: "请求太频繁，或者额度用完了。" };
    if (/HTTP \d+/.test(msg)) return { ok: false, message: `服务商返回了错误（${msg}）。` };
    return { ok: false, message: "连不上，检查地址、网络，以及是否允许访问这个网站。" };
  }
}
