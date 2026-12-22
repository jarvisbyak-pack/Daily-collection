import { getWorkspaceContext, signIn } from './supabase-auth.js';

const tabFiles = [
  './views/app-shell.html',
  './views/tab-collection.html',
  './views/tab-details.html',
  './views/tab-advances.html',
  './views/tab-pt.html',
  './views/tab-members.html',
  './views/tab-admin.html'
];

async function loadText(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error('Could not load ' + path + ' (' + response.status + ')');
  return response.text();
}

function renderLogin(root, message = '') {
  root.innerHTML = `
    <main class="auth-screen">
      <section class="auth-card">
        <div class="auth-mark">AK</div>
        <p class="auth-eyebrow">AK PACK FITNESS</p>
        <h1>Daily Collection</h1>
        <p class="auth-subtitle">Sign in to your secure gym workspace.</p>
        <form id="auth-form" autocomplete="on">
          <label for="auth-email">Email address</label>
          <input id="auth-email" name="email" type="email" autocomplete="username" required placeholder="name@example.com">
          <label for="auth-password">Password</label>
          <input id="auth-password" name="password" type="password" autocomplete="current-password" required placeholder="Your password">
          <p class="auth-error" id="auth-error" role="alert">${message.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}</p>
          <button class="btn auth-submit" id="auth-submit" type="submit">Sign in</button>
        </form>
        <p class="auth-footnote">New account? Open the invitation email and complete the password setup first.</p>
      </section>
    </main>`;

  const form = document.getElementById('auth-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = document.getElementById('auth-submit');
    const error = document.getElementById('auth-error');
    button.disabled = true;
    button.textContent = 'Signing in…';
    error.textContent = '';
    try {
      const result = await signIn(
        document.getElementById('auth-email').value,
        document.getElementById('auth-password').value
      );
      if (result.error) throw result.error;
      await bootstrap();
    } catch (err) {
      error.textContent = err.message || 'Sign-in failed. Check your email and password.';
    } finally {
      button.disabled = false;
      button.textContent = 'Sign in';
    }
  });
}

async function mountApp(root, context) {
  const files = await Promise.all(tabFiles.map(loadText));
  const [shell, ...tabs] = files;
  window.AKPF_CONTEXT = context;
  root.innerHTML = shell;
  document.getElementById('tab-views').innerHTML = tabs.join('\n');
  await import('./fresh-app.js');
}

async function bootstrap() {
  const root = document.getElementById('ui-root');
  try {
    const context = await getWorkspaceContext();
    if (!context) {
      renderLogin(root);
      return;
    }
    await mountApp(root, context);
  } catch (error) {
    renderLogin(root, error.message || 'Unable to open the workspace.');
    console.error('AK PACK authentication failed', error);
  }
}

bootstrap();
