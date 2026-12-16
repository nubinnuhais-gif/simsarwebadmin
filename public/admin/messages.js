/* Messages page of the admin: lists what visitors sent through the website's contact form. */
(function () {
  var KEY = 'decap-cms-user';
  var token; try { token = JSON.parse(localStorage.getItem(KEY)).token; } catch (e) {}
  if (!token) { location.replace('./'); return; } // not signed in: go to the sign-in page

  var list = document.getElementById('msgs-list');
  var note = document.getElementById('msgs-note');
  var count = document.getElementById('msgs-count');
  var tools = document.getElementById('msgs-tools');
  var search = document.getElementById('msgs-search');
  var seen = localStorage.getItem('messages-seen') || '';
  var all = [];

  function api(method, query) {
    return fetch('/api/admin/messages' + (query || ''), { method: method, headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) {
        if (r.status === 401) { localStorage.removeItem(KEY); location.replace('./'); throw new Error('signed out'); }
        return r.json().then(function (data) { if (!r.ok) throw new Error(data.error || 'failed'); return data; });
      });
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function when(iso) { return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }

  function draw() {
    var q = search.value.trim().toLowerCase();
    var shown = all.filter(function (m) { return !q || [m.name, m.email, m.company, m.message].join(' ').toLowerCase().indexOf(q) !== -1; });
    list.textContent = '';
    count.textContent = all.length ? '(' + all.length + ')' : '';
    tools.hidden = all.length === 0;
    note.hidden = shown.length > 0;
    note.textContent = all.length === 0 ? 'No messages yet. When someone uses the contact form on the website, it shows up here.' : 'Nothing matches that search.';
    shown.forEach(function (m) {
      var item = el('li', 'msg' + (m.date > seen ? ' msg--new' : ''));
      var head = el('div', 'msg__head');
      var who = el('div', 'msg__who');
      who.appendChild(el('strong', null, m.name));
      if (m.company) who.appendChild(el('span', null, m.company));
      head.appendChild(who);
      head.appendChild(el('time', 'msg__date', when(m.date)));
      item.appendChild(head);
      var mail = el('a', 'msg__mail', m.email); mail.href = 'mailto:' + m.email; item.appendChild(mail);
      item.appendChild(el('p', 'msg__text', m.message));
      var row = el('div', 'msg__actions');
      var reply = el('a', 'msgs__ghost', 'Reply by email'); reply.href = 'mailto:' + m.email + '?subject=' + encodeURIComponent('Re: your message to Simsarul Haq'); row.appendChild(reply);
      var del = el('button', 'msgs__ghost msgs__ghost--danger', 'Delete'); del.type = 'button';
      del.addEventListener('click', function () {
        if (!confirm('Delete the message from ' + m.name + '? This cannot be undone.')) return;
        del.disabled = true;
        api('DELETE', '?id=' + encodeURIComponent(m.id)).then(function () { all = all.filter(function (x) { return x.id !== m.id; }); draw(); })
          .catch(function (e) { del.disabled = false; if (e.message !== 'signed out') alert('Could not delete the message. Please try again.'); });
      });
      row.appendChild(del);
      item.appendChild(row);
      list.appendChild(item);
    });
  }

  search.addEventListener('input', draw);
  document.getElementById('msgs-export').addEventListener('click', function () {
    var cell = function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var rows = [['Date', 'Name', 'Email', 'Company', 'Message']].concat(all.map(function (m) { return [m.date, m.name, m.email, m.company, m.message]; }));
    var csv = '\ufeff' + rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'website-messages.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  api('GET').then(function (data) {
    all = data.messages;
    draw();
    if (all.length) localStorage.setItem('messages-seen', all[0].date); // newest first
  }).catch(function (e) { if (e.message !== 'signed out') { note.hidden = false; note.textContent = 'Could not load the messages. Refresh the page to try again.'; } });
})();
