import { GoogleGenAI } from "@google/genai";

const models = [
  "gemini-decision-2",
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
];
const key = process.env.GEMINI_API_KEY?.trim();
if (!key) {
  console.log(JSON.stringify({ configured: false }));
  process.exitCode = 1;
} else {
  const client = new GoogleGenAI({ apiKey: key, apiVersion: "v1beta" });

  async function observe(modelId, operation, run) {
    const started = performance.now();
    try {
      const facts = await run();
      console.log(JSON.stringify({ modelId, operation, ok: true, ms: Math.round(performance.now() - started), ...facts }));
      return facts;
    } catch (error) {
      const status = Number(error?.status ?? error?.statusCode);
      console.log(JSON.stringify({
        modelId, operation, ok: false, ms: Math.round(performance.now() - started),
        status: Number.isInteger(status) ? status : null,
        errorKind: ["AbortError", "TimeoutError", "TypeError"].includes(error?.name) ? error.name : null,
      }));
    }
  }

  await Promise.all(models.map((model) => observe(model, "models.get", async () => {
    const info = await client.models.get({ model, config: { abortSignal: AbortSignal.timeout(12000) } });
    return { nameMatches: info.name?.split("/").at(-1) === model, actions: info.supportedActions ?? null };
  })));

  await observe(models[0], "decisions.create", async () => {
    const response = await client.decisions.create({
      model: models[0],
      input: "An assay uses randomized allocation and blinded analysis.",
      questions: { random: { type: "noul", instructions: "Is random allocation explicitly stated?" } },
    }, { signal: AbortSignal.timeout(12000), maxRetries: 0 });
    return { answerType: response.answers?.random?.type ?? null, outputTokens: response.usage?.total_output_tokens ?? null };
  });

  async function interact(model, previousInteractionId) {
    return observe(model, previousInteractionId ? "interactions.continue" : "interactions.create", async () => {
      const response = await client.interactions.create({
        model,
        input: 'Return the JSON object {"ok":true}.',
        store: model.startsWith("gemini-"),
        ...(previousInteractionId && { previous_interaction_id: previousInteractionId }),
        response_format: { type: "text", mime_type: "application/json", schema: {
          type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"],
        } },
        generation_config: { max_output_tokens: 128 },
      }, { signal: AbortSignal.timeout(15000), maxRetries: 0 });
      const valid = JSON.parse(response.output_text ?? "null")?.ok === true;
      return { valid, outputTokens: response.usage?.total_output_tokens ?? null, interactionId: response.id ?? null };
    });
  }
  const interactions = await Promise.all(models.slice(1).map((model) => interact(model)));
  const stateful = interactions.findIndex((result, index) => index < 3 && result?.valid && result.interactionId);
  if (stateful >= 0) await interact(models[stateful + 1], interactions[stateful].interactionId);
}
