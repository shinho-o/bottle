// 시안 보기용: #home 같은 주소면 그 화면 하나만 보여준다. 빈 주소(#)면 전체.
(function () {
  const ids = ['home', 'turn', 'result', 'rank'];
  function apply() {
    const id = location.hash.slice(1);
    const solo = ids.includes(id);
    document.body.classList.toggle('solo', solo);
    document.querySelectorAll('.phone').forEach((p) => { p.hidden = solo && p.id !== id; });
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', apply);
  apply();
})();
