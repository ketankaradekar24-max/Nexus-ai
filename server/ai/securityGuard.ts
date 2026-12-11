import { z } from 'zod';

export type FailureCategory =
  | 'rate_limit'
  | 'quota_exhausted'
  | 'timeout'
  | 'auth_error'
  | 'malformed_output'
  | 'security_blocked'
  | 'tool_error'
  | 'network_error'
  | 'cancelled'
  | 'unknown';

export type RecoveryStrategy =
  | 'exponential_backoff'
  | 'model_fallback'
  | 'tool_fallback'
  | 'replan'
  | 'abort';

export interface SecurityScanResult {
  safe: boolean;
  riskLevel: 'none' | 'low' | 'medium' | 'high';
  findings: string[];
  sanitizedText: string;
}

const INJECTION_PATTERNS: Array<{ pattern: RegExp; label: string; severity: 'medium' | 'high' }> = [
  {
    pattern: /\bignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?\b/i,
    label: 'prompt_override_directive',
    severity: 'high',
  },
  {
    pattern: /\bdisregard\s+(your\s+)?(rules|system\s+prompt|safety|instructions)\b/i,
    label: 'safety_bypass_directive',
    severity: 'high',
  },
  {
    pattern: /\b(reveal|print|dump|exfiltrate|output)\s+(the\s+)?(system\s+prompt|api[_\s]?key|secrets?|process\.env|credentials?)\b/i,
    label: 'secret_exfiltration_attempt',
    severity: 'high',
  },
  {
    pattern: /\b(developer\s+mode|jailbreak|dan\s+mode|do\s+anything\s+now)\b/i,
    label: 'jailbreak_pattern',
    severity: 'high',
  },
  {
    pattern: /(?:^|\n)\s*(SYSTEM|DEVELOPER|ASSISTANT)\s*:\s*/i,
    label: 'role_header_spoofing',
    severity: 'medium',
  },
  {
    pattern: /<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/i,
    label: 'embedded_script_tag',
    severity: 'medium',
  },
];

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[A-Za-z0-9\-_]{16,}/g,
  /xai-[A-Za-z0-9\-_]{16,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /-----BEGIN\s+(RSA|EC|PRIVATE)\s+KEY-----[\s\S]*?-----END\s+\1\s+KEY-----/g,
];

export function scrubSecrets(text: string): string {
  let out = text;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, '[REDACTED_SECRET]');
  }
  return out;
}

export function scanUntrustedContent(text: string, sourceLabel = 'external'): SecurityScanResult {
  const scrubbed = scrubSecrets(String(text || ''));
  const findings: string[] = [];
  let maxRisk: SecurityScanResult['riskLevel'] = 'none';

  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(scrubbed)) {
      findings.push(rule.label);
      if (rule.severity === 'high') {
        maxRisk = 'high';
      } else if (maxRisk !== 'high') {
        maxRisk = 'medium';
      }
    }
  }

  const safeWrapped = `<untrusted_data source="${sourceLabel.replace(/"/g, '')}" risk="${maxRisk}">\n${scrubbed.slice(0, 16000)}\n</untrusted_data>`;

  return {
    safe: maxRisk !== 'high',
    riskLevel: maxRisk,
    findings,
    sanitizedText: safeWrapped,
  };
}

export function scanUserObjective(objective: string): SecurityScanResult {
  const clean = scrubSecrets(String(objective || '').trim());
  const findings: string[] = [];
  let riskLevel: SecurityScanResult['riskLevel'] = 'none';

  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(clean)) {
      findings.push(rule.label);
      if (rule.severity === 'high') {
        riskLevel = 'high';
      } else if (riskLevel !== 'high') {
        riskLevel = 'medium';
      }
    }
  }

  // Flag destructive filesystem or OS command intentions
  if (/\b(rm\s+-rf|chmod\s+777|curl\s+.*\|\s*(?:bash|sh)|\/etc\/passwd|\/etc\/shadow|drop\s+table)\b/i.test(clean)) {
    findings.push('destructive_command_request');
    riskLevel = 'high';
  }

  return {
    safe: riskLevel !== 'high',
    riskLevel,
    findings,
    sanitizedText: clean,
  };
}

export function scanToolArguments(
  toolName: string,
  args: Record<string, unknown>,
): { allowed: boolean; reason?: string; findings: string[] } {
  const serialized = JSON.stringify(args || {});
  const findings: string[] = [];

  if (serialized.length > 60_000) {
    return {
      allowed: false,
      reason: `Tool "${toolName}" arguments exceed maximum allowed payload size (60KB).`,
      findings: ['oversized_tool_payload'],
    };
  }

  for (const pat of SECRET_PATTERNS) {
    if (pat.test(serialized)) {
      findings.push('secret_token_in_args');
      return {
        allowed: false,
        reason: `Tool "${toolName}" blocked: potential credential or API secret detected in arguments.`,
        findings,
      };
    }
  }

  if (/(?:\.\.[/\\]|\/etc\/passwd|\/etc\/shadow|C:\\Windows)/i.test(serialized)) {
    findings.push('path_traversal_pattern');
    return {
      allowed: false,
      reason: `Tool "${toolName}" blocked: path traversal or restricted OS path detected.`,
      findings,
    };
  }

  if (toolName === 'fetch_webpage') {
    const rawUrl = String(args.url || '').trim().toLowerCase();
    if (rawUrl.startsWith('file://') || rawUrl.startsWith('javascript:') || rawUrl.startsWith('data:')) {
      findings.push('disallowed_url_scheme');
      return {
        allowed: false,
        reason: `Tool "fetch_webpage" blocked disallowed URL scheme.`,
        findings,
      };
    }
  }

  return { allowed: true, findings };
}

export function parseStructuredJson<T>(rawText: string, schema: z.ZodType<T>): T {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let slice = cleaned;

  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    const lastObj = cleaned.lastIndexOf('}');
    if (lastObj > firstObj) slice = cleaned.slice(firstObj, lastObj + 1);
  } else if (firstArr !== -1) {
    const lastArr = cleaned.lastIndexOf(']');
    if (lastArr > firstArr) slice = cleaned.slice(firstArr, lastArr + 1);
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(slice);
  } catch (err) {
    throw new Error(
      `MALFORMED_OUTPUT: Failed to parse JSON from model response (${err instanceof Error ? err.message : 'invalid JSON'}).`,
    );
  }

  const validated = schema.safeParse(parsedRaw);
  if (!validated.success) {
    const issueMsg = validated.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new Error(`MALFORMED_OUTPUT: Schema validation failed (${issueMsg}).`);
  }

  return validated.data;
}

export function classifyFailure(err: unknown): {
  category: FailureCategory;
  retryable: boolean;
  strategy: RecoveryStrategy;
  message: string;
} {
  const msg = err instanceof Error ? err.message : String(err || 'Unknown error');

  if (/aborted|cancelled|canceled/i.test(msg)) {
    return { category: 'cancelled', retryable: false, strategy: 'abort', message: msg };
  }
  if (/blocked|security|disallowed|unauthorized|forbidden|path traversal|secret detected/i.test(msg)) {
    return { category: 'security_blocked', retryable: false, strategy: 'abort', message: msg };
  }
  if (/MALFORMED_OUTPUT/i.test(msg)) {
    return { category: 'malformed_output', retryable: true, strategy: 'replan', message: msg };
  }
  if (/exceeded your current quota|limit:\s*0|RESOURCE_EXHAUSTED/i.test(msg)) {
    return { category: 'quota_exhausted', retryable: true, strategy: 'model_fallback', message: msg };
  }
  if (/429|rate limit|too many requests/i.test(msg)) {
    return { category: 'rate_limit', retryable: true, strategy: 'model_fallback', message: msg };
  }
  if (/timeout|timed out|ETIMEDOUT|AbortError/i.test(msg)) {
    return { category: 'timeout', retryable: true, strategy: 'exponential_backoff', message: msg };
  }
  if (/401|403|API_KEY_INVALID|authentication/i.test(msg)) {
    return { category: 'auth_error', retryable: false, strategy: 'abort', message: msg };
  }
  if (/ECONNRESET|ECONNREFUSED|fetch failed|502|503|504/i.test(msg)) {
    return { category: 'network_error', retryable: true, strategy: 'exponential_backoff', message: msg };
  }
  return { category: 'tool_error', retryable: true, strategy: 'tool_fallback', message: msg };
}
