/* ============================================================
   AI 오피스 · 앱 로직 (채팅 · 수다모드 · 무료 AI 키)
   ============================================================ */
(function () {
  'use strict';

  const CHARS = window.OFFICE_CHARACTERS;
  const BANTER = window.OFFICE_BANTER;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const PROVIDERS = {
    gemini: {
      name: 'Google Gemini',
      short: 'Gemini',
      keyUrl: 'https://aistudio.google.com/apikey',
      placeholder: 'AIza...',
      models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
      note: '카드 등록 없이 무료. 하루 무료 한도가 있어요.'
    },
    groq: {
      name: 'Groq',
      short: 'Groq',
      keyUrl: 'https://console.groq.com/keys',
      placeholder: 'gsk_...',
      models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'moonshotai/kimi-k2-instruct'],
      note: '빠르고 무료 한도가 넉넉해요.'
    },
    openrouter: {
      name: 'OpenRouter',
      short: 'OpenRouter',
      keyUrl: 'https://openrouter.ai/keys',
      placeholder: 'sk-or-v1-...',
      models: ['meta-llama/llama-3.3-70b-instruct:free', 'deepseek/deepseek-r1:free', 'google/gemini-2.0-flash-exp:free'],
      note: ':free 모델은 하루 횟수 제한이 있어요.'
    }
  };

  const LS = {
    settings: 'aioffice.settings.v1',
    chats: 'aioffice.chats.v1',
    chatty: 'aioffice.chatty.v1'
  };

  /* ---------------- 상태 ---------------- */
  function defaultSettings() {
    return {
      provider: 'gemini',
      providers: {
        gemini: { key: '', model: 'gemini-2.5-flash' },
        groq: { key: '', model: 'openai/gpt-oss-120b' },
        openrouter: { key: '', model: 'meta-llama/llama-3.3-70b-instruct:free' }
      }
    };
  }

  function loadSettings() {
    const d = defaultSettings();
    try {
      const s = JSON.parse(localStorage.getItem(LS.settings) || 'null');
      if (s && s.providers) {
        d.provider = PROVIDERS[s.provider] ? s.provider : 'gemini';
        for (const k of Object.keys(d.providers)) {
          if (s.providers[k]) {
            d.providers[k].key = String(s.providers[k].key || '');
            d.providers[k].model = String(s.providers[k].model || d.providers[k].model);
          }
        }
      }
    } catch (e) { /* 저장된 값이 깨졌으면 기본값 */ }
    return d;
  }

  function loadChats() {
    try {
      const o = JSON.parse(localStorage.getItem(LS.chats) || '{}');
      if (o && typeof o === 'object') return o;
    } catch (e) {}
    return {};
  }

  const state = {
    settings: loadSettings(),
    chats: loadChats(),
    chatty: localStorage.getItem(LS.chatty) !== '0',
    active: null,
    sending: false,
    chattyTimer: 0,
    banterLast: -1,
    recent: {},
    apiBanterCount: 0,
    apiBanterHour: Date.now(),
    lastChattyAt: 0,
    install: null,
    temp: null
  };

  let scene = null;
  let typingEl = null;
  let openedAt = 0;

  /* ---------------- 설정 도우미 ---------------- */
  const prov = () => state.settings.provider;
  const conf = () => state.settings.providers[prov()];
  const hasKey = () => !!(conf() && conf().key && conf().key.trim().length > 8);
  const modeLabel = () => hasKey() ? (PROVIDERS[prov()].short + ' 연결됨') : '데모 모드';

  function saveSettings() {
    try { localStorage.setItem(LS.settings, JSON.stringify(state.settings)); } catch (e) {}
  }
  function saveChats() {
    try { localStorage.setItem(LS.chats, JSON.stringify(state.chats)); } catch (e) {}
  }
  function saveChatty() {
    try { localStorage.setItem(LS.chatty, state.chatty ? '1' : '0'); } catch (e) {}
  }

  /* ---------------- 유틸 ---------------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmt(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\n/g, '<br>');
  }
  function firstLine(text) {
    let t = String(text).replace(/\*\*/g, '').replace(/^[\s\-•]+/gm, '');
    const cut = t.split(/\n/)[0].trim();
    return cut.length > 78 ? cut.slice(0, 76) + '…' : cut;
  }
  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms || 2400);
  }
  function timeStr(ts) {
    try {
      return new Date(ts).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  /* ---------------- 장면 ---------------- */
  function initScene() {
    scene = new window.OfficeScene($('office'), CHARS, {
      onSelect: (id) => openChat(id),
      onWalkEnd: (id, back) => {
        if (!back) setTimeout(() => scene.sendHome(id), 5000 + Math.random() * 5000);
      }
    });

    const ro = new ResizeObserver(() => scene.resize());
    ro.observe($('mapWrap'));

    // 인사 말풍선
    CHARS.forEach((c, i) => {
      setTimeout(() => scene.say(c.id, c.greeting, 9000), 700 + i * 2200);
    });

    // 가끔 커피바/회의 테이블로 산책
    (function stroll() {
      setTimeout(() => {
        if (!document.hidden && !scene.rm) {
          const ch = CHARS[Math.floor(Math.random() * CHARS.length)];
          scene.stroll(ch.id);
        }
        stroll();
      }, 26000 + Math.random() * 24000);
    })();
  }

  /* ---------------- 칩 ---------------- */
  function renderChips() {
    const box = $('chips');
    box.innerHTML = CHARS.map((c) => `
      <button class="chip" type="button" data-id="${c.id}" aria-label="${esc(c.name)} · ${esc(c.role)}와 대화">
        <span class="chip-av">${window.avatarSVG(c, 40)}</span>
        <span class="chip-tx"><b>${esc(c.name)}</b><i>${esc(c.role)}</i></span>
        <span class="chip-dot" style="background:${c.color}"></span>
      </button>`).join('');
    box.querySelectorAll('.chip').forEach((b) => {
      b.addEventListener('click', () => openChat(b.dataset.id));
    });
    syncChips();
  }
  function syncChips() {
    document.querySelectorAll('.chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.id === state.active);
    });
  }

  /* ---------------- 채팅 패널 ---------------- */
  function openChat(id) {
    const ch = CHARS.find((c) => c.id === id);
    if (!ch) return;
    state.active = id;
    scene.select(id);
    scene.focus(id);
    syncChips();

    $('chatAvatar').innerHTML = window.avatarSVG(ch, 38);
    $('chatName').textContent = ch.name;
    $('chatStatus').textContent = ch.role + ' · ' + ch.status;

    if (!state.chats[id] || !state.chats[id].length) {
      state.chats[id] = [{ role: 'assistant', text: ch.greeting, ts: Date.now(), hello: true }];
      saveChats();
    }
    renderMessages();
    renderQuick();
    updateModeUI();

    openedAt = Date.now();
    document.body.classList.add('chat-open');
    $('chatPanel').classList.add('open');
    $('chatPanel').setAttribute('aria-hidden', 'false');

    if (window.innerWidth >= 760) setTimeout(() => $('chatInput').focus(), 260);
    setTimeout(() => $('messages').scrollTop = $('messages').scrollHeight, 60);
  }

  function closeChat() {
    document.body.classList.remove('chat-open');
    $('chatPanel').classList.remove('open');
    $('chatPanel').setAttribute('aria-hidden', 'true');
    state.active = null;
    syncChips();
  }

  function messageHTML(m, ch) {
    if (m.role === 'user') {
      return `<div class="msg me"><div class="bubble">${fmt(m.text)}</div><time>${timeStr(m.ts)}</time></div>`;
    }
    return `<div class="msg them">
      <span class="msg-av">${window.avatarSVG(ch, 26)}</span>
      <div class="msg-main"><div class="bubble">${fmt(m.text)}</div><time>${timeStr(m.ts)}</time></div>
    </div>`;
  }

  function renderMessages() {
    const id = state.active;
    if (!id) return;
    const ch = CHARS.find((c) => c.id === id);
    const list = state.chats[id] || [];
    const box = $('messages');
    box.innerHTML = list.map((m) => messageHTML(m, ch)).join('');
    box.scrollTop = box.scrollHeight;
  }

  function appendMessage(m) {
    const id = state.active;
    if (!id) return;
    const ch = CHARS.find((c) => c.id === id);
    const box = $('messages');
    const wrap = document.createElement('div');
    wrap.innerHTML = messageHTML(m, ch);
    box.appendChild(wrap.firstElementChild);
    box.scrollTop = box.scrollHeight;
  }

  function addMessage(id, role, text) {
    const m = { role, text, ts: Date.now() };
    if (!state.chats[id]) state.chats[id] = [];
    state.chats[id].push(m);
    if (state.chats[id].length > 80) state.chats[id] = state.chats[id].slice(-80);
    saveChats();
    if (id === state.active) appendMessage(m);
  }

  function showTyping(on) {
    const box = $('messages');
    if (on) {
      if (typingEl) return;
      const ch = CHARS.find((c) => c.id === state.active);
      typingEl = document.createElement('div');
      typingEl.className = 'msg them typing';
      typingEl.innerHTML = `<span class="msg-av">${window.avatarSVG(ch, 26)}</span>
        <div class="msg-main"><div class="bubble dots"><i></i><i></i><i></i></div></div>`;
      box.appendChild(typingEl);
      box.scrollTop = box.scrollHeight;
    } else if (typingEl) {
      typingEl.remove();
      typingEl = null;
    }
  }

  function renderQuick() {
    const ch = CHARS.find((c) => c.id === state.active);
    const box = $('quick');
    if (!ch) { box.innerHTML = ''; return; }
    box.innerHTML = ch.prompts.map((p) => `<button type="button" class="quick-btn">${esc(p)}</button>`).join('');
    box.querySelectorAll('.quick-btn').forEach((b) => {
      b.addEventListener('click', () => sendMessage(b.textContent));
    });
  }

  async function sendMessage(text) {
    const id = state.active;
    if (!id || state.sending) return;
    const t = String(text || '').trim();
    if (!t) return;

    addMessage(id, 'user', t);
    $('chatInput').value = '';
    autosize();
    state.sending = true;
    $('sendBtn').disabled = true;
    scene.setTyping(id, true);
    showTyping(true);

    try {
      let reply;
      if (hasKey()) {
        reply = await aiChat(id, t);
      } else {
        await sleep(650 + Math.random() * 700);
        reply = demoChatReply(id, t);
      }
      addMessage(id, 'assistant', reply);
      scene.say(id, firstLine(reply), 10000);
    } catch (err) {
      const fb = demoChatReply(id, t);
      addMessage(id, 'assistant', fb);
      scene.say(id, firstLine(fb), 9000);
      toast('AI 연결 실패: ' + (err.message || '알 수 없는 오류') + ' — 데모 답변으로 대신했어요', 4200);
    } finally {
      state.sending = false;
      $('sendBtn').disabled = false;
      scene.setTyping(id, false);
      showTyping(false);
      if (document.body.classList.contains('chat-open') && state.active === id) $('chatInput').focus();
    }
  }

  function autosize() {
    const el = $('chatInput');
    el.style.height = 'auto';
    el.style.height = Math.min(112, el.scrollHeight) + 'px';
  }

  /* ---------------- 데모 대사 ---------------- */
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function demoChatReply(id, text) {
    const ch = CHARS.find((c) => c.id === id);
    const q = String(text).toLowerCase();
    let pool = [];
    for (const d of ch.demoReplies) {
      if (d.k.some((k) => q.includes(k))) pool = pool.concat(d.r);
    }
    if (q.match(/\?|어때|추천|해줘|알려|뭐가|어떻게/)) {
      // 질문엔 역할별 답을 우선
    }
    if (!pool.length) pool = ch.generic;
    // 최근에 쓴 대사는 피하기
    const recent = state.recent[id] || [];
    let candidates = pool.filter((p) => !recent.includes(p));
    if (!candidates.length) candidates = pool;
    const pickd = pick(candidates);
    state.recent[id] = (recent.concat(pickd)).slice(-6);
    return pickd;
  }

  function demoChattyLine(id) {
    const ch = CHARS.find((c) => c.id === id);
    const pool = ch.generic.concat(ch.demoReplies.reduce((a, d) => a.concat(d.r), []));
    const recent = state.recent[id] || [];
    let c = pool.filter((p) => !recent.includes(p));
    if (!c.length) c = pool;
    const line = pick(c);
    state.recent[id] = (recent.concat(line)).slice(-8);
    return line;
  }

  /* ---------------- 무료 AI 호출 ---------------- */
  function friendlyError(status, detail) {
    if (status === 401 || status === 403) return '키가 올바르지 않거나 권한이 없어요';
    if (status === 404) return '모델명을 찾을 수 없어요 (설정에서 모델명 확인)';
    if (status === 429) return '무료 사용량 한도를 넘었어요. 잠시 뒤 다시 시도해 주세요';
    if (status >= 500) return 'AI 서버가 잠시 불안정해요. 잠시 뒤 다시 시도해 주세요';
    return detail || '네트워크 오류예요. 인터넷 연결을 확인해 주세요';
  }

  async function callProvider(cfg, system, messages, opts) {
    opts = opts || {};
    const maxTokens = opts.maxTokens || 420;
    const temperature = opts.temperature == null ? 0.9 : opts.temperature;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 30000);
    try {
      let url, headers, body;
      if (cfg.provider === 'gemini') {
        url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(cfg.model) + ':generateContent?key=' + encodeURIComponent(cfg.key);
        headers = { 'Content-Type': 'application/json' };
        const gen = { temperature, maxOutputTokens: maxTokens };
        // Gemini 2.5 Flash는 생각(thinking) 토큰이 출력 한도를 잡아먹지 않게 끔
        if (/2\.5-flash/.test(cfg.model)) gen.thinkingConfig = { thinkingBudget: 0 };
        body = {
          system_instruction: { parts: [{ text: system }] },
          contents: messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.text }]
          })),
          generationConfig: gen
        };
      } else {
        url = cfg.provider === 'groq'
          ? 'https://api.groq.com/openai/v1/chat/completions'
          : 'https://openrouter.ai/api/v1/chat/completions';
        headers = {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + cfg.key
        };
        if (cfg.provider === 'openrouter') {
          headers['HTTP-Referer'] = location.origin || 'https://localhost';
          headers['X-Title'] = 'AI Office';
        }
        body = {
          model: cfg.model,
          messages: [{ role: 'system', content: system }].concat(
            messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text }))
          ),
          temperature,
          max_tokens: maxTokens
        };
      }

      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
      const raw = await res.text();
      if (!res.ok) {
        let detail = '';
        try {
          const j = JSON.parse(raw);
          detail = (j.error && (j.error.message || j.error.status)) || j.message || '';
        } catch (e) { detail = raw.slice(0, 120); }
        throw new Error(friendlyError(res.status, detail));
      }
      let data;
      try { data = JSON.parse(raw); } catch (e) { throw new Error('응답을 읽을 수 없어요'); }

      let out = '';
      if (cfg.provider === 'gemini') {
        const c = data.candidates && data.candidates[0];
        if (c && c.content && c.content.parts) out = c.content.parts.map((p) => p.text || '').join('');
      } else {
        const c = data.choices && data.choices[0];
        if (c && c.message) out = c.message.content || '';
      }
      out = String(out).trim();
      if (!out) throw new Error('빈 응답이 왔어요. 모델명을 확인해 주세요');
      return out;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('응답이 너무 늦어요(30초)');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async function aiChat(id, text) {
    const ch = CHARS.find((c) => c.id === id);
    const cfg = { provider: prov(), model: conf().model, key: conf().key.trim() };
    const history = (state.chats[id] || [])
      .filter((m) => !m.hello)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));
    return callProvider(cfg, ch.system, history, { maxTokens: 520, temperature: 0.92 });
  }

  /* ---------------- 수다모드 ---------------- */
  function scheduleChatty(delay) {
    clearTimeout(state.chattyTimer);
    if (!state.chatty) return;
    const base = hasKey() ? [26000, 40000] : [10000, 16000];
    const d = delay == null ? base[0] + Math.random() * (base[1] - base[0]) : delay;
    state.chattyTimer = setTimeout(runChatty, d);
  }

  async function runChatty() {
    if (!state.chatty) return;
    if (document.hidden) { scheduleChatty(8000); return; }
    const now = Date.now();
    if (now - state.lastChattyAt < 8000) { scheduleChatty(); return; }
    state.lastChattyAt = now;

    const banter = Math.random() < 0.6;
    try {
      if (hasKey() && canUseApiChatter()) {
        const ok = banter ? await apiBanter() : await apiSolo();
        if (!ok) demoChatty(banter);
      } else {
        demoChatty(banter);
      }
    } catch (e) {
      demoChatty(banter);
    }
    scheduleChatty();
  }

  function canUseApiChatter() {
    const now = Date.now();
    if (now - state.apiBanterHour > 3600000) {
      state.apiBanterHour = now;
      state.apiBanterCount = 0;
    }
    const cap = prov() === 'openrouter' ? 12 : (prov() === 'groq' ? 60 : 30);
    return state.apiBanterCount < cap;
  }

  function demoChatty(banter) {
    if (!banter) {
      const ch = pick(CHARS);
      scene.say(ch.id, demoChattyLine(ch.id), 9000);
      return;
    }
    let idx = Math.floor(Math.random() * BANTER.length);
    if (idx === state.banterLast) idx = (idx + 1) % BANTER.length;
    state.banterLast = idx;
    const b = BANTER[idx];
    const line = pick(b.lines);
    const a = CHARS.find((c) => c.id === b.a);
    const c2 = CHARS.find((c) => c.id === b.b);
    playBanter(a, c2, line[0], line[1]);
  }

  function playBanter(a, b, first, second) {
    scene.say(a.id, first, 8500);
    setTimeout(() => {
      if (!state.chatty) return;
      scene.say(b.id, second, 8500);
    }, 2200);
  }

  async function apiSolo() {
    const ch = pick(CHARS);
    const sys = ch.system + ' 지금은 혼잣말이다. 사장님에게 하는 짧은 한 줄(35자 이내)을 만든다. 따옴표 없이 말만.';
    try {
      state.apiBanterCount++;
      const out = await callProvider(
        { provider: prov(), model: conf().model, key: conf().key.trim() },
        sys,
        [{ role: 'user', text: '혼잣말 한 줄. JSON 없이 텍스트만.' }],
        { maxTokens: 110, temperature: 0.95, timeout: 15000 }
      );
      let line = out.trim();
      if (line.charAt(0) === '{') {
        const mm = line.match(/\{[\s\S]*\}/);
        try {
          const jj = JSON.parse(mm && mm[0]);
          if (jj.lines && jj.lines[0] && jj.lines[0].text) line = jj.lines[0].text;
        } catch (e) {}
      }
      line = line.replace(/^["'\s]+|["'\s]+$/g, '').replace(/^[가-힣]{1,4}\s*:\s*/, '').split('\n')[0].slice(0, 70);
      if (!line || line.charAt(0) === '{') return false;
      scene.say(ch.id, line, 9000);
      return true;
    } catch (e) { return false; }
  }

  async function apiBanter() {
    const pair = pick(BANTER);
    const a = CHARS.find((c) => c.id === pair.a);
    const b = CHARS.find((c) => c.id === pair.b);
    const sys = `너는 오피스 캐릭터 대화 작가다.
캐릭터 A: ${a.name} (${a.role}) — ${a.system}
캐릭터 B: ${b.name} (${b.role}) — ${b.system}
두 사람의 짧은 티키타카 2줄을 만든다. 각 대사는 32자 이내, 이모지 금지.
반드시 JSON만 출력: {"lines":[{"speaker":"${a.name}","text":"..."},{"speaker":"${b.name}","text":"..."}]}`;
    try {
      state.apiBanterCount++;
      const out = await callProvider(
        { provider: prov(), model: conf().model, key: conf().key.trim() },
        sys,
        [{ role: 'user', text: '지금 두 사람이 주고받는 짧은 대화 한 쌍. JSON만.' }],
        { maxTokens: 260, temperature: 0.95, timeout: 15000 }
      );
      const m = out.match(/\{[\s\S]*\}/);
      if (!m) return false;
      const j = JSON.parse(m[0]);
      if (!j.lines || j.lines.length < 2) return false;
      const l1 = String(j.lines[0].text || '').slice(0, 60);
      const l2 = String(j.lines[1].text || '').slice(0, 60);
      if (!l1 || !l2) return false;
      const sp1 = String(j.lines[0].speaker || '');
      const speaker1 = sp1.includes(b.name) ? b : a;
      const speaker2 = speaker1 === a ? b : a;
      playBanter(speaker1, speaker2, l1, l2);
      return true;
    } catch (e) { return false; }
  }

  function setChatty(on, silent) {
    state.chatty = !!on;
    saveChatty();
    const btn = $('chattyBtn');
    btn.setAttribute('aria-checked', state.chatty ? 'true' : 'false');
    btn.classList.toggle('on', state.chatty);
    if (state.chatty) {
      scheduleChatty(1200);
      if (!silent) toast('수다모드 ON · 캐릭터들이 떠들기 시작해요');
    } else {
      clearTimeout(state.chattyTimer);
      if (!silent) toast('수다모드 OFF · 조용히 일합니다');
    }
  }

  /* ---------------- 모드 표시 ---------------- */
  function updateModeUI() {
    const sub = $('officeSub');
    sub.textContent = '4명 근무 중 · ' + modeLabel();
    const modeText = $('chatModeText');
    const bar = $('chatMode');
    if (!modeText) return;
    if (hasKey()) {
      modeText.textContent = PROVIDERS[prov()].short + ' · ' + conf().model;
      bar.classList.add('live');
      $('chatModeCfg').textContent = '설정';
    } else {
      modeText.textContent = '데모 모드 · 키를 넣으면 진짜 AI가 답해요';
      bar.classList.remove('live');
      $('chatModeCfg').textContent = '키 넣기';
    }
  }

  /* ---------------- 설정 모달 ---------------- */
  function openSettings() {
    state.temp = {
      provider: prov(),
      providers: JSON.parse(JSON.stringify(state.settings.providers))
    };
    renderTabs();
    loadProviderForm(state.temp.provider);
    $('settingsModal').hidden = false;
    document.body.classList.add('modal-open');
    setTimeout(() => $('apiKey').focus(), 200);
  }

  function closeSettings() {
    $('settingsModal').hidden = true;
    document.body.classList.remove('modal-open');
  }

  function renderTabs() {
    const box = $('providerTabs');
    box.innerHTML = Object.keys(PROVIDERS).map((k) => {
      const p = PROVIDERS[k];
      const has = state.temp.providers[k].key && state.temp.providers[k].key.length > 8;
      return `<button type="button" class="tab ${state.temp.provider === k ? 'active' : ''}" data-p="${k}" role="tab" aria-selected="${state.temp.provider === k}">
        <span>${p.name}</span><i class="tab-dot ${has ? 'on' : ''}"></i></button>`;
    }).join('');
    box.querySelectorAll('.tab').forEach((b) => {
      b.addEventListener('click', () => {
        stashForm();
        state.temp.provider = b.dataset.p;
        renderTabs();
        loadProviderForm(b.dataset.p);
      });
    });
  }

  function loadProviderForm(k) {
    const p = PROVIDERS[k];
    const val = state.temp.providers[k];
    $('apiKey').value = val.key || '';
    $('apiKey').placeholder = p.placeholder;
    $('modelInput').value = val.model || '';
    $('keyLink').href = p.keyUrl;
    $('modelList').innerHTML = p.models.map((m) => `<option value="${m}">`).join('');
    $('testResult').textContent = '';
    $('testResult').className = 'test-result';
  }

  function stashForm() {
    if (!state.temp) return;
    const k = state.temp.provider;
    state.temp.providers[k].key = $('apiKey').value.trim();
    state.temp.providers[k].model = $('modelInput').value.trim() || state.temp.providers[k].model;
  }

  function saveFromForm() {
    stashForm();
    state.settings.provider = state.temp.provider;
    state.settings.providers = JSON.parse(JSON.stringify(state.temp.providers));
    saveSettings();
    updateModeUI();
    toast(hasKey() ? PROVIDERS[prov()].short + ' 키를 저장했어요. 이제 진짜 AI가 답해요!' : '저장했어요. 키가 없으면 데모 모드로 대화합니다.');
    closeSettings();
  }

  async function testConnection() {
    stashForm();
    const k = state.temp.provider;
    const cfg = {
      provider: k,
      model: state.temp.providers[k].model,
      key: (state.temp.providers[k].key || '').trim()
    };
    const res = $('testResult');
    if (!cfg.key || cfg.key.length < 8) {
      res.textContent = '키를 먼저 입력해 주세요';
      res.className = 'test-result err';
      return;
    }
    res.textContent = '테스트 중…';
    res.className = 'test-result';
    $('testBtn').disabled = true;
    const t0 = performance.now();
    try {
      const out = await callProvider(cfg, '연결 테스트. 아주 짧게 답한다.', [{ role: 'user', text: '연결됨이라고만 답해.' }], { maxTokens: 64, temperature: 0, timeout: 20000 });
      const ms = Math.round(performance.now() - t0);
      res.textContent = '연결됨 · ' + cfg.model + ' · ' + (ms / 1000).toFixed(1) + '초 · 저장을 눌러 적용';
      res.className = 'test-result ok';
      // 응답이 왔으면 키를 임시 저장해 두어 바로 쓸 수 있게
      state.temp.providers[k].key = cfg.key;
      renderTabs();
    } catch (e) {
      res.textContent = e.message || '연결 실패';
      res.className = 'test-result err';
    } finally {
      $('testBtn').disabled = false;
    }
  }

  function clearKey() {
    stashForm();
    state.temp.providers[state.temp.provider].key = '';
    $('apiKey').value = '';
    renderTabs();
    $('testResult').textContent = '키를 지웠어요. 저장을 눌러 반영하세요.';
    $('testResult').className = 'test-result';
  }

  /* ---------------- 설치(PWA) ---------------- */
  function setupInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.install = e;
      $('installBtn2').hidden = false;
    });
    const ask = async () => {
      if (state.install) {
        state.install.prompt();
        const r = await state.install.userChoice;
        if (r && r.outcome === 'accepted') toast('홈 화면에 추가되었어요!');
        state.install = null;
        $('installBtn2').hidden = true;
      } else {
        toast('크롬 메뉴 ⋮ → "홈 화면에 추가"를 눌러 주세요', 3800);
      }
    };
    $('installBtn2').addEventListener('click', ask);
    if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone) {
      $('installRow').hidden = true;
    }
  }

  /* ---------------- 이벤트 ---------------- */
  function bind() {
    $('zoomIn').addEventListener('click', () => scene.zoomButton(1));
    $('zoomOut').addEventListener('click', () => scene.zoomButton(-1));
    $('zoomReset').addEventListener('click', () => scene.fit());

    $('chattyBtn').addEventListener('click', () => setChatty(!state.chatty));
    $('settingsBtn').addEventListener('click', openSettings);
    $('settingsClose').addEventListener('click', closeSettings);
    $('settingsModal').addEventListener('click', (e) => { if (e.target === $('settingsModal')) closeSettings(); });
    $('saveSettings').addEventListener('click', saveFromForm);
    $('testBtn').addEventListener('click', testConnection);
    $('clearKey').addEventListener('click', clearKey);
    $('toggleKey').addEventListener('click', () => {
      const inp = $('apiKey');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('toggleKey').textContent = show ? '숨김' : '보기';
    });
    $('chatModeCfg').addEventListener('click', openSettings);

    $('chatClose').addEventListener('click', closeChat);
    $('chatClear').addEventListener('click', () => {
      if (!state.active) return;
      if (!window.confirm('이 캐릭터와의 대화를 모두 지울까요?')) return;
      const ch = CHARS.find((c) => c.id === state.active);
      state.chats[state.active] = [{ role: 'assistant', text: ch.greeting, ts: Date.now(), hello: true }];
      saveChats();
      renderMessages();
      toast('대화를 새로 시작했어요');
    });

    $('composer').addEventListener('submit', (e) => {
      e.preventDefault();
      sendMessage($('chatInput').value);
    });
    const inp = $('chatInput');
    inp.addEventListener('input', autosize);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage(inp.value);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('settingsModal').hidden) closeSettings();
        else if (document.body.classList.contains('chat-open')) closeChat();
      }
    });

    // 모바일 스크림
    $('scrim').addEventListener('click', () => {
      if (Date.now() - openedAt < 450) return; // 열자마자 같은 탭으로 닫히지 않게
      closeChat();
    });

    // 수다모드 초기 상태
    const btn = $('chattyBtn');
    btn.setAttribute('aria-checked', state.chatty ? 'true' : 'false');
    btn.classList.toggle('on', state.chatty);

    // 서비스 워커
    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  /* ---------------- 시작 ---------------- */
  function boot() {
    renderChips();
    initScene();
    bind();
    setupInstall();
    updateModeUI();

    if (state.chatty) scheduleChatty(hasKey() ? 14000 + Math.random() * 4000 : 10000 + Math.random() * 3000);
    setTimeout(() => $('mapHint').classList.add('hide'), 6500);
    // 폰트·레이아웃이 자리 잡은 뒤 한 번 더 화면에 맞춤
    setTimeout(() => { if (scene && !scene.touched) scene._initialView(); }, 700);

    // 디버깅·확장용 (앱 자체는 쓰지 않음)
    window.AIOffice = {
      get scene() { return scene; },
      state: state,
      chars: CHARS,
      openChat: openChat,
      closeChat: closeChat,
      hasKey: hasKey,
      sendMessage: sendMessage,
      settings: () => state.settings,
      chattyTest: (kind) => (kind === 'banter' ? apiBanter() : apiSolo())
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
