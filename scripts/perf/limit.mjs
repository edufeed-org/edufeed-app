// How many concurrent subscriptions does a relay accept on one connection, and what happens to the rest?
const url = process.argv[2],
  N = Number(process.argv[3] || 40);
const ws = new WebSocket(url);
const eose = new Set(),
  notices = [],
  closed = [];
ws.onopen = () => {
  for (let i = 0; i < N; i++) ws.send(JSON.stringify(['REQ', 's' + i, { kinds: [0], limit: 1 }]));
};
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d[0] === 'EOSE') eose.add(d[1]);
  else if (d[0] === 'NOTICE') notices.push(d[1]);
  else if (d[0] === 'CLOSED') closed.push(d[1] + ':' + d[2]);
};
setTimeout(() => {
  const missing = [...Array(N).keys()].filter((i) => !eose.has('s' + i));
  console.log(
    url,
    'sent',
    N,
    'EOSE',
    eose.size,
    'NOTICE',
    notices.length,
    [...new Set(notices)].join('|'),
    'CLOSED',
    closed.length,
    closed[0] || '',
    '| unanswered subs:',
    missing.length,
    missing.slice(0, 5).join(','),
    '…'
  );
  ws.close();
}, 4000);
