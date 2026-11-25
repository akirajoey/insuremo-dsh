/** Shared by the pane and Host so credential-bearing input is rejected before a request. */
export function repositoryAddress(value: string): string | null {
  // The canonical address is also shown in a copyable native Git command.
  const format = /^(?:https:\/\/|ssh:\/\/(?:git@)?)(?:[A-Za-z0-9.-]+|\[[A-Fa-f0-9:]+\])(?::[0-9]+)?\/[A-Za-z0-9._~/-]+$/i;
  if (value.length > 2048 || /[\x00-\x20\x7f]/.test(value) || !format.test(value)) return null;
  try {
    const url = new URL(value);
    return url.pathname === "/" ? null : url.toString();
  } catch { return null; }
}
