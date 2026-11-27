// Runtime configuration
let runtimeConfig: {
  API_BASE_URL: string;
} | null = null;

// Configuration loading state
let configLoading = true;

// Default fallback configuration.
// An empty base URL means "same origin": requests go to `/api/...` and are
// forwarded to the backend by the Vite dev proxy (dev) or the reverse proxy (prod).
// Never hardcode 127.0.0.1 here — it resolves to the *visitor's* machine and
// breaks access from other hosts (e.g. http://<server-ip>:3000).
const defaultConfig = {
  API_BASE_URL: '',
};

// /api/config is only served by gateway/Lambda deployments. The local FastAPI
// backend has no such endpoint (404), so don't let it block app startup.
const RUNTIME_CONFIG_TIMEOUT_MS = 3000;

// Function to load runtime configuration
export async function loadRuntimeConfig(): Promise<void> {
  const controller = new AbortController();
  const timer = window.setTimeout(
    () => controller.abort(),
    RUNTIME_CONFIG_TIMEOUT_MS
  );
  try {
    // Try to load configuration from a config endpoint (gateway/Lambda only).
    const response = await fetch('/api/config', { signal: controller.signal });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      // Only parse as JSON if the response is actually JSON
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        // Ignore payloads without an explicit API_BASE_URL instead of storing
        // an object that would later resolve to `undefined/api/...`.
        if (typeof data?.API_BASE_URL === 'string') {
          runtimeConfig = { API_BASE_URL: data.API_BASE_URL };
          console.log('Runtime config loaded successfully');
        }
      }
    }
  } catch (error) {
    // 404, timeout, network failure or non-JSON: fall back to Vite env/default.
    console.log('Failed to load runtime config, using fallback:', error);
  } finally {
    window.clearTimeout(timer);
    configLoading = false;
  }
}

// Get current configuration
export function getConfig() {
  // If config is still loading, return default config to avoid using stale Vite env vars
  if (configLoading) {
    console.log('Config still loading, using default config');
    return defaultConfig;
  }

  // First try runtime config (for Lambda)
  if (runtimeConfig) {
    console.log('Using runtime config');
    return runtimeConfig;
  }

  // Then try Vite environment variables (for local development)
  if (import.meta.env.VITE_API_BASE_URL) {
    const viteConfig = {
      API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
    };
    console.log('Using Vite environment config');
    return viteConfig;
  }

  // Finally fall back to default
  console.log('Using default config');
  return defaultConfig;
}

// Dynamic API_BASE_URL getter - this will always return the current config
export function getAPIBaseURL(): string {
  const baseURL = getConfig().API_BASE_URL;
  // If the base URL is just '/', return empty string to avoid double slashes and incorrect http:// prefix
  if (baseURL === '/') {
    return '';
  }
  return baseURL;
}

// For backward compatibility, but this should be avoided
// Removed static export to prevent using stale config values
// export const API_BASE_URL = getAPIBaseURL();

export const config = {
  get API_BASE_URL() {
    return getAPIBaseURL();
  },
};
