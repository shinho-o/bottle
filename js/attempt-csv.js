import { listAttempts } from './storage.js';

const columns = [
  ['시각', 'timestamp'],
  ['모드', 'mode'],
  ['닉네임', 'nickname'],
  ['AI 판정', 'aiVerdict'],
  ['사람 확정값', 'confirmedVerdict'],
  ['최고 score', 'bestScore'],
  ['판정 근거', 'reason'],
];

function cell(value) {
  let text = String(value ?? '');
  // 스프레드시트에서 사용자가 입력한 값을 수식으로 해석하지 않게 한다.
  if (typeof value === 'string' && /^(?:\s*[=+@-]|[\t\r\n])/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function formatAttemptCsv(attempts) {
  const rows = [
    columns.map(([label]) => label),
    ...attempts.map((attempt) => columns.map(([, key]) => attempt[key])),
  ];
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

export async function downloadAttemptCsv() {
  const csv = formatAttemptCsv(await listAttempts());
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'bottle-attempts.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
