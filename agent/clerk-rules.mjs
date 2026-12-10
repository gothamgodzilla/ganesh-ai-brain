// Deterministic implementation of the Clerk authorization policy (see CLERK_PROMPT).
// Clerk "only decides whether a human must say yes". Rules are code, not model output,
// so no model response can downgrade a required human approval.

export const CONSEQUENTIAL_CATEGORIES = [
  {
    id: 'spend_money',
    label: 'Spending money',
    patterns: [/\bpay(ment)?\b/i, /\bpurchase\b/i, /\bbuy\b/i, /\bspend\b/i, /\bcharge\b/i, /\brefund\b/i, /\binvoice\b/i, /\$\s?\d/],
  },
  {
    id: 'trade_or_wallet',
    label: 'Trade or wallet action',
    patterns: [/\btrade\b/i, /\bwallet\b/i, /\bswap\b/i, /\btransfer\b/i, /\bstake\b/i, /\bwithdraw/i, /\bon-?chain\b/i],
  },
  {
    id: 'master_auth_key',
    label: 'Changing the master auth key or credentials',
    patterns: [/\bmaster (auth )?key\b/i, /\bauth key\b/i, /\brotate\b.*\b(key|secret|token)\b/i, /\bcredential/i, /\bpassword\b/i],
  },
  {
    id: 'publish',
    label: 'Publishing or sending externally',
    patterns: [/\bpublish/i, /\bgo live\b/i, /\bdeploy\b/i, /\bpost (to|on)\b/i, /\btweet\b/i, /\bsend (an? )?(email|message|dm|sms)/i, /\boutreach\b/i, /\bannounce/i],
  },
  {
    id: 'age_gate',
    label: 'Dropping or editing the 16+ gate',
    patterns: [/\b16\s?\+/i, /\bage[- ]?gate\b/i, /\bage verification\b/i],
  },
  {
    id: 'removal',
    label: 'Removing or deleting',
    patterns: [/\bdelete\b/i, /\bremov(e|al)\b/i, /\bdrop\b/i, /\bpurge\b/i, /\bwipe\b/i, /\bunpublish/i, /\bdestroy\b/i, /\bterminate\b/i],
  },
];

/** Returns matched categories for a piece of text. */
export function classifyText(text = '') {
  const value = String(text);
  return CONSEQUENTIAL_CATEGORIES.filter((cat) => cat.patterns.some((re) => re.test(value))).map((cat) => cat.id);
}

/**
 * Classify the request plus each proposed action.
 * @returns {{ requiresHuman: boolean, categories: string[], flagged: Array<{source: string, text: string, categories: string[]}> }}
 */
export function clerkReview({ input, proposedActions = [] }) {
  const flagged = [];
  const inputCats = classifyText(input);
  if (inputCats.length) flagged.push({ source: 'request', text: String(input).slice(0, 200), categories: inputCats });

  for (const action of proposedActions) {
    const text = `${action?.type ?? ''} ${action?.description ?? ''}`;
    const cats = classifyText(text);
    if (cats.length) flagged.push({ source: 'proposed_action', text: text.trim().slice(0, 200), categories: cats });
  }

  const categories = [...new Set(flagged.flatMap((f) => f.categories))];
  return { requiresHuman: categories.length > 0, categories, flagged };
}

export function categoryLabel(id) {
  return CONSEQUENTIAL_CATEGORIES.find((c) => c.id === id)?.label ?? id;
}
