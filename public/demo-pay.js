const id = new URLSearchParams(location.search).get('id');
const act = (pay) => async () => {
  await fetch('/api/demo-pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, pay }) });
  location.assign(`/status?id=${encodeURIComponent(id)}`);
};
document.getElementById('pay').addEventListener('click', act(true));
document.getElementById('decline').addEventListener('click', act(false));
