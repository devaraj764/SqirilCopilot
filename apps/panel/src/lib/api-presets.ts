// Model API services the panel offers to connect to. url is the OpenAI-compatible base address; key says whether the service needs an API key.
export const API_PRESETS = [
  { name: "OpenAI", url: "https://api.openai.com/v1", key: true },
  { name: "OpenRouter (hundreds of models)", url: "https://openrouter.ai/api/v1", key: true },
  { name: "Groq", url: "https://api.groq.com/openai/v1", key: true },
  { name: "DeepSeek", url: "https://api.deepseek.com/v1", key: true },
  { name: "Mistral", url: "https://api.mistral.ai/v1", key: true },
  { name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", key: true },
  { name: "Ollama (on this computer)", url: "http://localhost:11434/v1", key: false },
  { name: "LM Studio (on this computer)", url: "http://localhost:1234/v1", key: false },
]


export const isLocalUrl = (u: string) => /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])/i.test(u)
