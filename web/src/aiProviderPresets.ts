export interface AIProviderPreset {
  key: string; label: string; endpoint: string; model: string; fallbackModel: string; isLocal: boolean; hint: string;
}

export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  { key: "openai", label: "OpenAI", endpoint: "https://api.openai.com/v1", model: "gpt-4o-mini", fallbackModel: "gpt-3.5-turbo", isLocal: false, hint: "Official OpenAI API endpoint." },
  { key: "anthropic", label: "Anthropic / LiteLLM", endpoint: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-20241022", fallbackModel: "claude-3-haiku", isLocal: false, hint: "Anthropic API or LiteLLM gateway." },
  { key: "openrouter", label: "OpenRouter", endpoint: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", fallbackModel: "anthropic/claude-3-haiku", isLocal: false, hint: "OpenRouter multi-model gateway." },
  { key: "ollama", label: "Ollama (Local)", endpoint: "http://localhost:11434/v1", model: "llama3", fallbackModel: "mistral", isLocal: true, hint: "Local Ollama instance for sensitive data." },
  { key: "lmstudio", label: "LM Studio (Local)", endpoint: "http://localhost:1234/v1", model: "local-model", fallbackModel: "", isLocal: true, hint: "Local LM Studio server." },
  { key: "omniroute", label: "OmniRoute", endpoint: "https://omniroute.ai/v1", model: "coding-stable", fallbackModel: "coding-fast", isLocal: false, hint: "OmniRoute multi-provider gateway." },
  { key: "litellm", label: "LiteLLM Proxy", endpoint: "http://localhost:4000/v1", model: "gpt-4o", fallbackModel: "gpt-3.5-turbo", isLocal: true, hint: "Self-hosted LiteLLM routing proxy." },
];
