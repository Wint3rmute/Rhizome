// Hands bytes to the browser as a file download: the only way a static web
// app can put a file on the user's disk.
export function downloadBytes(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  type: string,
): void {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked on the next task: the click has started the download by then.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
