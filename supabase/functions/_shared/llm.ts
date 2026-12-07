// Free-only LLM chat (Andreas 17-nov: no paid AI). Groq first; its org has been restricted since 21-nov (400/403),
// so fall back to OpenRouter models priced $0. shortcut: free models come and go, re-check https://openrouter.ai/api/v1/models if both fail.
const OR_FREE = ["nvidia/nemotron-3.5-super-vl:free", "openrouter/free"];

type Msg = { role: string; content: string };

async function post(url: string, key: string | undefined, body: unknown) {
  if (!key) throw new Error("no_key");
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`http_${r.status}`);
  const text = String((await r.json())?.choices?.[0]?.message?.content ?? "").trim();
  if (!text) throw new Error("empty");
  return text;
}

export async function chat(messages: Msg[], opts: { maxTokens?: number; json?: boolean } = {}) {
  const errors: string[] = [];
  const fmt = opts.json ? { response_format: { type: "json_object" } } : {};
  try {
    return await post("https://api.groq.com/openai/v1/chat/completions", Deno.env.get("GROQ_API_KEY"),
      { model: "openai/gpt-oss-120b", reasoning_effort: "low", temperature: 0.2, max_completion_tokens: opts.maxTokens ?? 700, messages, ...fmt });
  } catch (e) { errors.push(`groq:${(e as Error).message}`); }
  for (const model of OR_FREE) {
    try {
      return await post("https://openrouter.ai/api/v1/chat/completions", Deno.env.get("OPENROUTER_API_KEY"),
        { model, temperature: 0.2, max_tokens: opts.maxTokens ?? 700, messages });
    } catch (e) { errors.push(`${model}:${(e as Error).message}`); }
  }
  throw new Error(`llm_all_failed ${errors.join(" | ")}`);
}

// Models without json mode sometimes wrap JSON in prose or ``` fences.
export function parseJson(text: string) {
  const s = text.indexOf("{"), e = text.lastIndexOf("}");
  if (s < 0 || e < s) throw new Error("no_json");
  return JSON.parse(text.slice(s, e + 1));
}
