export function triageConfig() {
  return {
    apiKey: process.env.ANTHROPIC_API_KEY?.trim(),
    model: process.env.TRIAGE_MODEL?.trim(),
  };
}
