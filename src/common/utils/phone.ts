export function normalizeBangladeshPhone(input: string): string | null {
  const cleaned = input.replace(/[\s-]/g, '');
  if (/^01\d{9}$/.test(cleaned)) {
    return `+880${cleaned.slice(1)}`;
  }
  if (/^8801\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^\+8801\d{9}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}
