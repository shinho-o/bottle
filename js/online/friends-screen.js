// 친구 화면: 닉네임으로 신청, 받은 신청 수락/거절, 친구 목록(접속 상태 · 상대 전적), 친선전 신청
import * as online from './service.js';
import { tierBadge } from '../tiers.js';
import { h, icon, avatar, button } from '../ui.js';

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
    $('friend-incoming').replaceChildren(...list.map((p) => card(p, [
      button('거절', 'btn btn-quiet btn-xs', async () => { await online.respondFriend(p.id, false); load(); }),
      button('수락', 'btn btn-tint btn-xs', async () => { await online.respondFriend(p.id, true); flash(`${p.nickname}님과 친구가 됐어요.`); load(); }),
    ])));
  }

  function renderFriends(list) {
    $('friend-count').textContent = list.length ? `${list.length}명` : '';
    const box = $('friend-list');
    box.replaceChildren();
    if (!list.length) {
      box.append(h('li', 'msg', '아직 친구가 없어요. 위에서 친구 닉네임으로 신청해 보세요.'));
      return;
    }
    for (const f of list) {
      const actions = [];
      if (f.online && f.status === 'waiting') {
        actions.push(button('친선전', 'btn btn-tint btn-xs', () => onlineScreen.challengeFriend(f)));
      } else {
        const b = button(f.online ? '경기 중' : '오프라인', 'btn btn-quiet btn-xs');
        b.disabled = true;
        actions.push(b);
      }
      actions.push(removeBtn(f, '친구 끊기'));
      const r = f.record;
      const record = r && r.w + r.l + r.d ? `상대 전적 ${r.w}승 ${r.l}패${r.d ? ` ${r.d}무` : ''}` : null;
      box.append(card(f, actions, { showOnline: true, extra: record }));
    }
  }

  function renderOutgoing(list) {
    $('friend-outgoing-box').hidden = !list.length;
    $('friend-outgoing').replaceChildren(...list.map((p) => card(p, [removeBtn(p, '취소')])));
  }

  // 두 번 눌러야 지워지는 버튼
  function removeBtn(p, label) {
    let armed = null;
    const b = button('', 'icon-btn', async () => {
      if (!armed) {
        b.replaceChildren(`${label}?`);
        b.classList.add('armed');
        armed = setTimeout(() => {
          armed = null;
          b.classList.remove('armed');
          b.replaceChildren(icon('icon-close', 'icon-s'));
        }, 3000);
        return;
      }
      clearTimeout(armed);
      await online.removeFriend(p.id);
      load();
    });
    b.append(icon('icon-close', 'icon-s'));
    b.setAttribute('aria-label', label);
    return b;
  }

  function card(p, actions, { showOnline = false, extra = null } = {}) {
    // 첫 줄은 티어·점수, 둘째 줄은 동네·상대 전적
    const more = [p.region, extra].filter(Boolean).join(' · ');
    const cap = [tierBadge(p.elo, { score: true }), more ? h('span', '', more) : null];
    const face = avatar(p.nickname, showOnline && p.online ? 'online' : '');
    if (showOnline) face.setAttribute('aria-label', p.online ? '접속 중' : '접속 안 함');
    return h('li', 'row person',
      face,
      h('span', 'name', h('b', '', h('span', 'ellipsis', p.nickname)), h('span', 'cap', ...cap)),
      h('span', 'acts', ...actions));
  }

  $('friend-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = e.target.elements.nickname;
    const name = input.value.trim();
    if (!name) return;
    try {
      const st = await online.requestFriend(name);
      flash(st === 'accepted' ? `${name}님과 친구가 됐어요.` : `${name}님에게 친구 신청을 보냈어요.`);
      input.value = '';
      load();
    } catch (err) {
      flash(err.message);
    }
  });

  $('btn-friends-refresh').addEventListener('click', load);
  online.onFriendSignal(() => { if (timer) load(); });

  function flash(msg) { $('friend-msg').textContent = msg; }

  return { show, leave };
}
