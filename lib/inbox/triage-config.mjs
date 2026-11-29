export function triageConfig() {
  return {
    apiKey: process.env.OPENAI_API_KEY?.trim(),
    model: process.env.TRIAGE_MODEL?.trim(),
  };
}
