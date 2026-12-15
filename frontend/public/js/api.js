// public/js/api.js — Shared MotoSheba API fetch wrapper, formatters & session helper
(function () {
  async function request(url, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  window.msApi = {
    get: (url) => request(url, { method: 'GET' }),
    post: (url, body) => request(url, { method: 'POST', body }),
    patch: (url, body) => request(url, { method: 'PATCH', body }),
    del: (url) => request(url, { method: 'DELETE' }),
  };

  window.msFmt = {
    bdt: (n) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-US'),
    date: (d) => {
      if (!d) return '—';
      try {
        return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      } catch {
        return String(d);
      }
    },
    datetime: (d) => {
      if (!d) return '—';
      try {
        return new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      } catch {
        return String(d);
      }
    },
  };

  // Global Alpine auth store
  document.addEventListener('alpine:init', () => {
    Alpine.store('auth', {
      user: null,
      profile: null,
      loaded: false,
      async init() {
        try {
          const data = await window.msApi.get('/api/auth/me');
          this.user = data.user || null;
          this.profile = data.profile || null;
        } catch {
          this.user = null;
          this.profile = null;
        } finally {
          this.loaded = true;
        }
      },
      async logout() {
        try {
          await window.msApi.post('/api/auth/logout', {});
        } catch {}
        this.user = null;
        this.profile = null;
        window.location.href = '/';
      },
    });
    Alpine.store('auth').init();
  });
})();
