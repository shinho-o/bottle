// 친구 화면: 닉네임으로 신청, 받은 신청 수락/거절, 친구 목록(접속 상태 · 상대 전적), 친선전 신청
import * as online from './service.js';
import { tierOf } from '../tiers.js';

export function createFriendsScreen({ $, showScreen, onlineScreen }) {
  let timer = null;
  let loading = false;

  async function show() {
    for (const el of document.querySelectorAll('[data-mock]')) el.hidden = !online.IS_MOCK;
    $('friend-msg').textContent = '';
    const me = await online.getProfile().catch(() => null);
    $('friends-need-profile').hidden = Boolean(me);
    $('friend-add-form').hidden = !me;
    if (!me) {
      $('friend-list').replaceChildren();
      return;
    }
    await load();
    clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden) load(); }, 8000); // 접속 상태 새로고침
  }

  function leave() {
    clearInterval(timer);
    timer = null;
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const { friends, incoming, outgoing } = await online.listFriends();
      renderIncoming(incoming);
      renderFriends(friends);
      renderOutgoing(outgoing);
    } catch (err) {
      $('friend-msg').textContent = err.message;
    } finally {
      loading = false;
    }
  }

  function renderIncoming(list) {
    $('friend-incoming-box').hidden = !list.length;
    const box = $('friend-incoming');
    box.replaceChildren();
    for (const p of list) {
      box.append(card(p, [
        btn('수락', 'btn btn-ok btn-inline', async () => { await online.respondFriend(p.id, true); flash(`${p.nickname}님과 친구가 됐어요!`); load(); }),
        btn('거절', 'btn btn-secondary btn-inline', async () => { await online.respondFriend(p.id, false); load(); }),
      ]));
    }
  }

  function renderFriends(list) {
    $('friend-count').textContent = list.length ? `${list.length}명` : '';
    const box = $('friend-list');
    box.replaceChildren();
    if (!list.length) {
      box.append(el('p', '아직 친구가 없어요. 위에서 친구 닉네임으로 신청해 보세요!', 'hint'));
      return;
    }
    for (const f of list) {
      const actions = [];
      if (f.online && f.status === 'waiting') {
        actions.push(btn('🤝 친선전', 'btn btn-primary btn-inline', () => onlineScreen.challengeFriend(f)));
      } else {
        const b = btn(f.online ? '경기 중' : '오프라인', 'btn btn-secondary btn-inline', () => {});
        b.disabled = true;
        actions.push(b);
      }
      actions.push(removeBtn(f, '친구 끊기'));
      const c = card(f, actions, true);
      const r = f.record;
      if (r && r.w + r.l + r.d) c.querySelector('.hint').textContent += ` · 상대 전적 ${r.w}승 ${r.l}패${r.d ? ` ${r.d}무` : ''}`;
      box.append(c);
    }
  }

  function renderOutgoing(list) {
    $('friend-outgoing-box').hidden = !list.length;
    const box = $('friend-outgoing');
    box.replaceChildren();
    for (const p of list) box.append(card(p, [removeBtn(p, '취소')]));
  }

  // 두 번 눌러야 지워지는 버튼
  function removeBtn(p, label) {
    let armed = null;
    const b = btn('✕', 'icon-mini', async () => {
      if (!armed) {
        b.textContent = `${label}?`;
        armed = setTimeout(() => { armed = null; b.textContent = '✕'; }, 3000);
        return;
      }
      clearTimeout(armed);
      await online.removeFriend(p.id);
      load();
    });
    b.setAttribute('aria-label', label);
    return b;
  }

  function card(p, actions, showOnline = false) {
    const c = document.createElement('div');
    c.className = 'player-card';
    const info = document.createElement('div');
    const t = tierOf(p.elo);
    const name = el('strong', '');
    if (showOnline) name.append(el('span', '', `dot ${p.online ? 'on' : ''}`));
    name.append(p.nickname);
    info.append(name, el('span', `${t.icon} ${t.name} ${p.elo}${p.region ? ` · ${p.region}` : ''}`, 'hint'));
    const act = document.createElement('div');
    act.className = 'card-actions';
    act.append(...actions);
    c.append(info, act);
    return c;
  }

  $('friend-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = e.target.elements.nickname;
    const name = input.value.trim();
    if (!name) return;
    try {
      const st = await online.requestFriend(name);
      flash(st === 'accepted' ? `${name}님과 친구가 됐어요!` : `${name}님에게 친구 신청을 보냈어요.`);
      input.value = '';
      load();
    } catch (err) {
      flash(err.message);
    }
  });

  $('btn-friends-refresh').addEventListener('click', load);
  online.onFriendSignal(() => { if (timer) load(); });

  function flash(msg) { $('friend-msg').textContent = msg; }
  function el(tag, text, className) {
    const e = document.createElement(tag);
    e.textContent = text;
    if (className) e.className = className;
    return e;
  }
  function btn(text, className, onClick) {
    const b = el('button', text, className);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  return { show, leave };
}
