// Browser delivery of an export: a downloaded file or the clipboard. Never a network request.

const toJsonText = (value) => JSON.stringify(value, null, 2);

export function downloadJsonFile(filename, value) {
  const blob = new Blob([toJsonText(value)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function copyJsonToClipboard(value) {
  await navigator.clipboard.writeText(toJsonText(value));
}
