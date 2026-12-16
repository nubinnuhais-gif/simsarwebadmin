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

  // A "Messages" entry in the content manager's left menu (under Site settings), with the number of new
  // contact-form messages. The menu is drawn by Decap, so we copy one of its own entries to match the look
  // and put ours back whenever Decap redraws the menu.
  function messagesButton() {
    var fresh = 0;
    function add() {
      if (document.getElementById('msg-link')) return;
      var links = document.querySelectorAll('aside a[href*="/collections/"], [class*="SidebarContainer"] a[href*="/collections/"]');
      var last = links[links.length - 1];
      var row = last && last.closest('li');
      if (!row || !row.parentNode) return;
      var copy = row.cloneNode(true);
      var link = copy.querySelector('a');
      link.id = 'msg-link';
      link.href = base + 'messages.html';
      link.removeAttribute('aria-current');
      link.classList.remove('sidebar-active', 'active');
      for (var i = link.childNodes.length - 1; i >= 0; i--) if (link.childNodes[i].nodeType === 3) link.removeChild(link.childNodes[i]);
      link.appendChild(document.createTextNode('Messages'));
      if (fresh) { var n = document.createElement('span'); n.className = 'msg-count'; n.textContent = fresh; link.appendChild(n); }
      link.addEventListener('click', function (e) { e.stopPropagation(); location.href = link.href; e.preventDefault(); }, true);
      row.parentNode.appendChild(copy);
    }
    new MutationObserver(add).observe(document.body, { childList: true, subtree: true });
    add();
    var token; try { token = JSON.parse(localStorage.getItem(KEY)).token; } catch (e) { return; }
    fetch('/api/admin/messages', { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        var seen = localStorage.getItem('messages-seen') || '';
        fresh = data.messages.filter(function (m) { return m.date > seen; }).length;
        var old = document.getElementById('msg-link');
        if (old && fresh) { old.closest('li').remove(); add(); }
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
