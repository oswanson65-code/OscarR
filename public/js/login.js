const form = document.getElementById('login-form');
const errorEl = document.getElementById('error');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorEl.textContent = '';
  const submitBtn = form.querySelector('button');
  submitBtn.disabled = true;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('email').value.trim(),
        password: document.getElementById('password').value,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errorEl.textContent = data.error || 'Sign in failed.';
      return;
    }
    const params = new URLSearchParams(location.search);
    const next = params.get('next');
    location.href = next && next.startsWith('/') ? next : '/';
  } catch (err) {
    errorEl.textContent = 'Could not reach the server. Try again.';
  } finally {
    submitBtn.disabled = false;
  }
});
