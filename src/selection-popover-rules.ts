import { canonicalUrl } from "./model";
import { CLOUD_AUTH_STORAGE_KEY, DEFAULT_CLOUD_SERVER } from "./cloud-store";

export const SELECTION_POPOVER_DISABLED_KEY = "localmark.selectionPopoverDisabled";

export type SelectionPopoverDisabledRules = {
  initialized: boolean;
  hosts: string[];
  urls: string[];
};

export function normalizeRuleHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const u = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return u.hostname.toLowerCase();
  } catch {
    return trimmed.toLowerCase().replace(/^https?:\/\//i, "").split("/")[0]?.split(":")[0] ?? "";
  }
}

export function normalizeRuleUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return canonicalUrl(trimmed);
  } catch {
    return trimmed;
  }
}

export function defaultDisabledHosts(cloudServerUrl?: string): string[] {
  const hosts = new Set<string>();
  const def = normalizeRuleHost(DEFAULT_CLOUD_SERVER);
  if (def) hosts.add(def);
  if (cloudServerUrl) {
    const custom = normalizeRuleHost(cloudServerUrl);
    if (custom) hosts.add(custom);
  }
  return [...hosts];
}

export function normalizeSelectionPopoverRules(
  raw: unknown,
  cloudServerUrl?: string,
): SelectionPopoverDisabledRules {
  if (!raw || typeof raw !== "object") {
    return {
      initialized: true,
      hosts: defaultDisabledHosts(cloudServerUrl),
      urls: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const initialized = obj.initialized === true;
  const rawHosts = Array.isArray(obj.hosts) ? obj.hosts : [];
  const rawUrls = Array.isArray(obj.urls) ? obj.urls : [];
  const hosts = new Set<string>();
  if (!initialized) {
    for (const h of defaultDisabledHosts(cloudServerUrl)) hosts.add(h);
  }
  for (const item of rawHosts) {
    if (typeof item !== "string") continue;
    const h = normalizeRuleHost(item);
    if (h) hosts.add(h);
  }
  const urls = new Set<string>();
  for (const item of rawUrls) {
    if (typeof item !== "string") continue;
    const u = normalizeRuleUrl(item);
    if (u) urls.add(u);
  }
  return {
    initialized: true,
    hosts: [...hosts],
    urls: [...urls],
  };
}

export function matchSelectionPopoverDisabled(
  rules: SelectionPopoverDisabledRules,
  rawUrl: string,
): { disabled: boolean; byHost: boolean; byUrl: boolean; host: string; url: string } {
  const host = normalizeRuleHost(rawUrl);
  const url = normalizeRuleUrl(rawUrl);
  const byHost = Boolean(host && rules.hosts.includes(host));
  const byUrl = Boolean(url && rules.urls.includes(url));
  return {
    disabled: byHost || byUrl,
    byHost,
    byUrl,
    host,
    url,
  };
}

export function toggleUrlSelectionPopoverDisabled(
  rules: SelectionPopoverDisabledRules,
  rawUrl: string,
): SelectionPopoverDisabledRules {
  const url = normalizeRuleUrl(rawUrl);
  if (!url) return rules;
  const exists = rules.urls.includes(url);
  return {
    initialized: true,
    hosts: [...rules.hosts],
    urls: exists ? rules.urls.filter((u) => u !== url) : [...rules.urls, url],
  };
}

export function toggleHostSelectionPopoverDisabled(
  rules: SelectionPopoverDisabledRules,
  rawUrl: string,
): SelectionPopoverDisabledRules {
  const host = normalizeRuleHost(rawUrl);
  if (!host) return rules;
  const exists = rules.hosts.includes(host);
  return {
    initialized: true,
    hosts: exists ? rules.hosts.filter((h) => h !== host) : [...rules.hosts, host],
    urls: [...rules.urls],
  };
}

export async function loadSelectionPopoverRules(): Promise<SelectionPopoverDisabledRules> {
  if (!chrome.storage?.local) {
    return normalizeSelectionPopoverRules(null);
  }
  const bag = await chrome.storage.local.get([
    SELECTION_POPOVER_DISABLED_KEY,
    CLOUD_AUTH_STORAGE_KEY,
  ]);
  const auth = bag?.[CLOUD_AUTH_STORAGE_KEY] as { serverUrl?: string } | undefined;
  const raw = bag?.[SELECTION_POPOVER_DISABLED_KEY];
  const normalized = normalizeSelectionPopoverRules(raw, auth?.serverUrl);
  if (!raw || typeof raw !== "object" || (raw as Record<string, unknown>).initialized !== true) {
    await chrome.storage.local.set({ [SELECTION_POPOVER_DISABLED_KEY]: normalized }).catch(() => {});
  }
  return normalized;
}

export async function saveSelectionPopoverRules(
  rules: SelectionPopoverDisabledRules,
): Promise<SelectionPopoverDisabledRules> {
  const normalized: SelectionPopoverDisabledRules = {
    initialized: true,
    hosts: [...new Set(rules.hosts.map(normalizeRuleHost).filter(Boolean))],
    urls: [...new Set(rules.urls.map(normalizeRuleUrl).filter(Boolean))],
  };
  if (chrome.storage?.local) {
    await chrome.storage.local.set({ [SELECTION_POPOVER_DISABLED_KEY]: normalized });
  }
  return normalized;
}

export function watchSelectionPopoverRules(
  onChange: (rules: SelectionPopoverDisabledRules) => void,
): () => void {
  void loadSelectionPopoverRules().then(onChange).catch(() => {});
  if (!chrome.storage?.onChanged) return () => {};
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== "local" || !(SELECTION_POPOVER_DISABLED_KEY in changes)) return;
    onChange(normalizeSelectionPopoverRules(changes[SELECTION_POPOVER_DISABLED_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
