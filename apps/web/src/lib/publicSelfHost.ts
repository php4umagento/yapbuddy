export const PUBLIC_SELF_HOST_REPO = "https://github.com/php4umagento/yapbuddy";
export const PUBLIC_SELF_HOST_ZIP = `${PUBLIC_SELF_HOST_REPO}/archive/refs/heads/main.zip`;
export const PUBLIC_SELF_HOST_DOCS = `${PUBLIC_SELF_HOST_REPO}/blob/main/docs/SELF_HOSTING.md`;
export const PUBLIC_SELF_HOST_README = `${PUBLIC_SELF_HOST_REPO}#start-on-this-computer`;

/** GitHub reports size 0 until the first public commit lands. */
export function isPublicSelfHostPublished(repo: { size?: unknown } | null | undefined): boolean {
  return typeof repo?.size === "number" && repo.size > 0;
}

export async function fetchPublicSelfHostPublished(
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetcher("https://api.github.com/repos/php4umagento/yapbuddy", {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return false;
    return isPublicSelfHostPublished((await res.json()) as { size?: unknown });
  } catch {
    return false;
  }
}
