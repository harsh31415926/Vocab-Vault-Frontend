const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.MODE === 'development'
    ? 'http://localhost:5001/api'
    : 'https://vocab-vault-1.onrender.com/api')
).replace(/\/$/, '');

const REQUEST_TIMEOUT_MS = Number(import.meta.env.VITE_API_TIMEOUT_MS || 15_000);
const LOGIN_RETRY_POLICY = {
  maxAttempts: 3,
  attemptTimeoutMs: 25_000,
  totalTimeoutMs: 70_000,
  retryDelayMs: 1_500,
};

let authToken = localStorage.getItem('vocab_vault_token') || null;

export const setToken = (token) => {
  authToken = token;
  if (token) {
    localStorage.setItem('vocab_vault_token', token);
  } else {
    localStorage.removeItem('vocab_vault_token');
  }
};

export const getToken = () => authToken;

export const isLoggedIn = () => !!authToken;

const delay = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

const isRetryableError = (error) => (
  error?.name === 'AbortError' ||
  error instanceof TypeError ||
  error?.status >= 500
);

const fetchAPI = async (endpoint, options = {}) => {
  const { retry, ...requestOptions } = options;
  const url = `${API_BASE}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(requestOptions.headers || {}),
  };

  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const policy = retry || { maxAttempts: 1, attemptTimeoutMs: REQUEST_TIMEOUT_MS };
  const deadline = Date.now() + (policy.totalTimeoutMs || policy.attemptTimeoutMs);
  let lastError;

  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), Math.min(policy.attemptTimeoutMs, remainingMs));

    try {
      const response = await fetch(url, { ...requestOptions, headers, signal: controller.signal });
      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await response.json()
        : { error: 'The vocabulary service returned an unexpected response.' };

      if (!response.ok) {
        const error = new Error(data.error || 'Something went wrong');
        error.status = response.status;
        throw error;
      }

      return data;
    } catch (error) {
      lastError = error;
      const hasAnotherAttempt = attempt < policy.maxAttempts;
      const hasTimeRemaining = deadline - Date.now() > (policy.retryDelayMs || 0);
      if (!hasAnotherAttempt || !hasTimeRemaining || !isRetryableError(error)) break;
      await delay(policy.retryDelayMs || 0);
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  if (lastError?.name === 'AbortError') {
    throw new Error(retry
      ? 'The vocabulary service is still waking up. Please wait a moment and try again.'
      : 'The vocabulary service is taking too long to respond. Please try again.');
  }
  if (lastError instanceof TypeError) {
    throw new Error(retry
      ? 'Unable to wake the vocabulary service. Please check your connection and try again.'
      : 'Unable to reach the vocabulary service. Please check your connection and try again.');
  }
  throw lastError || new Error('The vocabulary service is unavailable. Please try again.');
};

export const api = {
  // Auth
  login: async (email, password) => {
    const res = await fetchAPI('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      retry: LOGIN_RETRY_POLICY,
    });
    if (res.token) setToken(res.token);
    return res;
  },

  register: async (email, password) => {
    const res = await fetchAPI('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.token) setToken(res.token);
    return res;
  },

  logout: () => {
    setToken(null);
  },

  // Vocabularies CRUD
  getVocabularies: async (filters = {}) => {
    const params = new URLSearchParams();
    if (filters.search) params.append('search', filters.search);
    if (filters.favorite) params.append('favorite', 'true');
    if (filters.tag) params.append('tag', filters.tag);
    
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    return fetchAPI(`/vocabularies${queryStr}`);
  },

  getVocabulary: async (id) => {
    return fetchAPI(`/vocabularies/${id}`);
  },

  createVocabulary: async (vocabData) => {
    return fetchAPI('/vocabularies', {
      method: 'POST',
      body: JSON.stringify(vocabData),
    });
  },

  createVocabularies: async (entries) => {
    return fetchAPI('/vocabularies/bulk', {
      method: 'POST',
      body: JSON.stringify({ entries }),
    });
  },

  updateVocabulary: async (id, vocabData) => {
    return fetchAPI(`/vocabularies/${id}`, {
      method: 'PUT',
      body: JSON.stringify(vocabData),
    });
  },

  deleteVocabulary: async (id) => {
    return fetchAPI(`/vocabularies/${id}`, {
      method: 'DELETE',
    });
  },

  deleteVocabularies: async (ids) => {
    return fetchAPI('/vocabularies/bulk', {
      method: 'DELETE',
      body: JSON.stringify({ ids }),
    });
  },

  duplicateVocabulary: async (id) => {
    return fetchAPI(`/vocabularies/${id}/duplicate`, {
      method: 'POST',
    });
  }
};
