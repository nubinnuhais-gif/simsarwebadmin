/* Sign-in gate for the content manager.
   Signed out: shows the email and password form. Signed in: loads Decap CMS (pinned) and the preview templates. */
(function () {
  var KEY = 'decap-cms-user'; // where Decap keeps the signed-in user
  var DECAP = 'https://unpkg.com/decap-cms@3.19.0/dist/decap-cms.js';
  var base = document.currentScript.src.replace(/login\.js.*$/, '');
  var page = document.getElementById('login');
  var form = document.getElementById('login-form');
  var error = document.getElementById('login-error');
  var button = form.querySelector('button');

  function load(src, then) {
    var s = document.createElement('script');
    s.src = src;
    s.onload = then;
    document.body.appendChild(s);
  }

  function startManager() {
    page.hidden = true;
    load(DECAP, function () { load(base + 'preview.js'); });
    // Logging out in the manager (or a rejected session) brings back this sign-in page.
    setInterval(function () { if (!localStorage.getItem(KEY)) location.reload(); }, 1000);
    messagesButton();
  }

  // A "Messages" button on top of the content manager, with the number of new contact-form messages.
  function messagesButton() {
    var link = document.createElement('a');
    link.className = 'msg-button';
    link.href = base + 'messages.html';
    link.textContent = 'Messages';
    document.body.appendChild(link);
    var token; try { token = JSON.parse(localStorage.getItem(KEY)).token; } catch (e) { return; }
    fetch('/api/admin/messages', { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        var seen = localStorage.getItem('messages-seen') || '';
        var fresh = data.messages.filter(function (m) { return m.date > seen; }).length;
        if (fresh) { var n = document.createElement('span'); n.className = 'msg-button__count'; n.textContent = fresh; link.appendChild(n); }
      }).catch(function () {});
  }

  function fail(message) {
    error.textContent = message;
    error.hidden = false;
    button.disabled = false;
    button.textContent = 'Sign in';
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = form.email.value.trim();
    var password = form.password.value;
    if (!email || !password) return fail('Enter your email and password.');
    error.hidden = true;
    button.disabled = true;
    button.textContent = 'Signing in…';
    fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password }),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok || !data.token) return fail(data.error || 'Sign-in is not available right now. Please try again.');
        localStorage.setItem(KEY, JSON.stringify({ backendName: data.backend, token: data.token }));
        form.reset();
        startManager();
      });
    }).catch(function () { fail('Could not reach the sign-in service. Check your connection and try again.'); });
  });

  if (localStorage.getItem(KEY)) startManager();
  else { page.hidden = false; form.email.focus(); }
})();
