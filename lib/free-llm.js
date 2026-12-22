// Cadena de proveedores LLM gratuitos con fallback automático — CONSEJO MEDIANOS ANCIANOS
// Adaptado del patrón de VIGO AI ADMINISTRATION (lib/providers.ts + lib/llm.ts).
// Fuente del catálogo: github.com/mnfst/awesome-free-llm-apis
//
// Cadena de refuerzo: Groq → Gemini → Cohere → Cloudflare → OVHcloud (anónimo).
// OpenRouter es el primario (en el caller que usa este módulo).

const PROVIDERS = {
  groq: {
    name: 'groq',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    envKeyVar: 'GROQ_API_KEY',
    defaultModel: 'openai/gpt-oss-120b',
    envModelVar: 'GROQ_MODEL',
    freeTierNotes: '30 RPM · 1.000 req/día · 200K tokens/día.',
  },
  gemini: {
    name: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    envKeyVar: 'GEMINI_API_KEY',
    defaultModel: 'gemini-2.5-flash',
    envModelVar: 'GEMINI_MODEL',
    freeTierNotes: 'Free tier de AI Studio (aistudio.google.com).',
  },
  cohere: {
    name: 'cohere',
    endpoint: 'https://api.cohere.ai/compatibility/v1/chat/completions',
    envKeyVar: 'COHERE_API_KEY',
    defaultModel: 'command-r7b-12-2024',
    envModelVar: 'COHERE_MODEL',
    freeTierNotes: '1.000 llamadas/mes · 20 RPM. Uso NO comercial en clave Trial.',
  },
  cloudflare: {
    name: 'cloudflare',
    endpoint: 'https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions',
    envKeyVar: 'CLOUDFLARE_API_KEY',
    requiredEnvVars: ['CLOUDFLARE_ACCOUNT_ID'],
    defaultModel: '@cf/openai/gpt-oss-120b',
    envModelVar: 'CLOUDFLARE_MODEL',
    freeTierNotes: '10.000 neurons/día compartidas.',
  },
  ovh: {
    name: 'ovh',
    endpoint: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
    defaultModel: 'Meta-Llama-3_3-70B-Instruct',
    envModelVar: 'OVHAI_MODEL',
    freeTierNotes: 'Anónimo: 2 RPM por IP y modelo, sin registro. Hosting UE. No-reasoning (gpt-oss devuelve content vacío con max_tokens bajos).',
  },
};

function providerConfigured(p) {
  const vars = [p.envKeyVar, ...(p.requiredEnvVars || [])].filter(Boolean);
  return vars.every((v) => Boolean(process.env[v]));
}

function providerModel(p) {
  const override = p.envModelVar ? process.env[p.envModelVar] : undefined;
  return override || p.defaultModel;
}

function providerEndpoint(p) {
  return p.endpoint.replace(/\{([A-Z_][A-Z0-9_]*)\}/g, (m, v) => process.env[v] || m);
}

/** true si hay algún proveedor de refuerzo con clave configurado (OVH anónimo no cuenta) */
function freeLlmConfigured() {
  return Object.values(PROVIDERS).some((p) => p.envKeyVar !== undefined && providerConfigured(p));
}

const TIMEOUT_MS = 30000;

async function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

/**
 * Cadena de refuerzo: devuelve el texto del primer proveedor que responde.
 * Lanza si todos fallan. `messages` ya incluye el system prompt del agente.
 */
async function callFallback(messages, { temperature = 0.7, maxTokens = 1024 } = {}) {
  const errors = [];

  for (const prov of Object.values(PROVIDERS)) {
    if (!providerConfigured(prov)) continue;
    const model = providerModel(prov);
    const key = prov.envKeyVar ? process.env[prov.envKeyVar] : undefined;
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;

    try {
      const res = await withTimeout(
        fetch(providerEndpoint(prov), {
          method: 'POST',
          headers,
          body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
        }),
        TIMEOUT_MS
      );
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`${prov.name} ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text) throw new Error(`${prov.name}: respuesta vacía`);
      return { text, provider: prov.name, model: (data && data.model) || model };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${prov.name}: ${msg}`);
      console.warn(`[free-llm] ${prov.name} falló:`, msg);
    }
  }

  throw new Error(`Todos los proveedores de refuerzo fallaron → ${errors.join(' | ')}`);
}

module.exports = { PROVIDERS, providerConfigured, providerModel, providerEndpoint, freeLlmConfigured, callFallback };
