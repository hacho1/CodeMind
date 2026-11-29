export function containsSecret(text: string) {
  return /\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{32,})\b|-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9_.~+-]{12,}|\b(?:password|passwd|client_secret|api[_ -]?key|access[_ -]?token)\s*[:=]\s*["']?[A-Za-z0-9_.~!@#$%^&*+-]{8,}/i.test(text);
}
