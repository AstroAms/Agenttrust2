// Calls any OpenAI-compatible model. Retries when the model is busy or too slow.
const tool = (name, description, properties = {}) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required: Object.keys(properties) } } });

async function chat(messages, tools, { signal, onRetry = () => {} } = {}) {
  const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = process.env;
  if (!LLM_BASE_URL || !LLM_MODEL) throw Error("Set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in .env, then restart.");
  for (let left = 3; ; left--) {
    let problem;
    try {
      const timeout = AbortSignal.timeout(30000);
      const res = await fetch(`${LLM_BASE_URL.replace(/\/$/, "")}/chat/completions`, { method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY}` },
        body: JSON.stringify({ model: LLM_MODEL, messages, tools }), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (res.ok) return (await res.json()).choices[0].message;
      const details = await res.text();
      problem = Error(`The model returned ${res.status}: ${details.slice(0, 300)}`);
      if (res.status !== 429 && res.status < 500) left = 0;
      if (res.status === 429 && details.includes("PerDay")) { // waiting a few seconds won't help
        problem = Error(`Today's free quota for ${LLM_MODEL} is used up. Set another LLM_MODEL in .env and restart, or try again tomorrow.`);
        left = 0;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      problem = err.name === "TimeoutError" ? Error("The model took too long to answer.") : err;
    }
    if (left <= 0) throw problem;
    onRetry();
    await new Promise((r) => setTimeout(r, (4 - left) * 2000));
  }
}
module.exports = { chat, tool };
