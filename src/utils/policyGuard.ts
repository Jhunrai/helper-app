export const MAIL_SENDING_ENABLED = true;

const MEETUP_PATTERNS: Array<{label: string; regex: RegExp}> = [
  {
    label: 'Meetup / visit in person',
    regex: /\b(meet\s*up|meetup|meet\s+(?:you|u)\s+(?:soon|in\s+person|tonight|tomorrow|this\s+week|one\s+day)|see\s+(?:you|u)\s+in\s+person|see\s+(?:you|u)\s+soon|see\s+each\s+other|in\s+real\s+life|irl\s+meet|date\s+in\s+person|be\s+together|being\s+together|together\s+in\s+person|together\s+soon|beside\s+(?:you|u)|next\s+to\s+(?:you|u)|in\s+my\s+arms)\b/gi,
  },
  {
    label: 'Travel / visit promise',
    regex: /\b((?:come\s+)?visit\s+(?:you|u)|fly\s+to\s+(?:you|u)|fly\s+out\s+to|book\s+(?:a\s+)?(?:flight|ticket)|buy\s+(?:a\s+)?ticket|pack\s+my\s+bags\s+for\s+(?:you|u)|at\s+the\s+airport|my\s+flight\s+to)\b/gi,
  },
];

const CONTACT_EXCHANGE_PATTERNS: Array<{label: string; regex: RegExp}> = [
  {
    label: 'Exchange / phone number',
    regex: /\b(exchange\s+(?:our\s+|phone\s+)?numbers?|swap\s+(?:our\s+)?numbers?|trade\s+numbers?|share\s+(?:my|your|ur|our)\s+number|give\s+(?:you|u|me)\s+(?:my|your|ur)\s+number|send\s+(?:you|u|me)\s+(?:my|your|ur)\s+number|phone\s*number|cell\s*number|mobile\s*number|my\s+number\s+is|ur\s+number|your\s+number)\b/gi,
  },
  {
    label: 'Off-platform contact / app',
    regex: /\b(text\s+me\s+(?:on|at)|call\s+me\s+(?:on|at)|whats\s*app|telegram|viber|wechat|line\s*id|skype|snapchat|instagram|facebook|personal\s+email|gmail\.com|yahoo\.com|off\s+this\s+(?:site|app|platform)|outside\s+(?:this|the)\s+(?:site|app|platform))\b/gi,
  },
  {
    label: 'Real-world shipping / address',
    regex: /\b(ship(?:ping)?\s+(?:it|this|that|something|a\s+gift)?\s*to\s+(?:you|u|your|ur)|shipping\s+address|home\s+address|mailing\s+address|send\s+(?:you|u)\s+(?:a\s+)?(?:package|parcel)|deliver\s+to\s+(?:you|u|your|ur)\s+(?:house|home|place|address))\b/gi,
  },
  {
    label: 'Phone digits',
    regex: /(?:\+?\d[\s().-]*){7,}/g,
  },
];

const FALSE_PROMISE_PATTERNS: Array<{label: string; regex: RegExp}> = [
  {
    label: 'False media/favor promise',
    regex: /\b(i\s+(?:will|promise\s+to)\s+(?:send|give|show|share)\s+(?:you|u)\s+(?:my|some|more|a|exclusive)?\s*(?:pics?|photos?|pictures?|videos?|vids?|selfies?|favors?)|i['’]ll\s+(?:definitely\s+)?(?:send|give|show|share)\s+(?:you|u)\s+(?:my|some|more|a|exclusive)?\s*(?:pics?|photos?|pictures?|videos?|vids?|selfies?|favors?)|promise\s+(?:to\s+send|i(?:'ll|\s+will)\s+send))\b/gi,
  },
];

const RESTRICTED_AND_GIFT_PATTERNS: Array<{label: string; regex: RegExp}> = [
  {
    label: 'Direct gift/money ask',
    regex: /\b(buy\s+me|send\s+me\s+(?:money|cash|credits?|gifts?|presents?|coins?)|wire\s+transfer|bank\s+transfer|western\s+union|moneygram|financial\s+help|need\s+money|pay\s+for\s+my|my\s+credits?|your\s+credits?|ur\s+credits?)\b/gi,
  },
  {
    label: 'Direct gift command',
    regex: /(?<!would\s+)\b(send\s+me\s+(?:a|an|that|some)?\s*(?:teddy\s*bear|roses?|flowers?|coffee|gift|chocolate|ring|present))\b/gi,
  },
  {
    label: 'Shift / logging-off mention',
    regex: /\b(my\s+shift|on\s+shift|end\s+of\s+(?:my\s+)?shift|shift\s+is\s+(?:over|ending)|logging\s+off|log\s+off|clock(?:ing)?\s+out|operator\s+shift)\b/gi,
  },
  {
    label: 'Restricted safety topic',
    regex: /\b(underage|minor\s+girl|minor\s+boy|csam|nonconsensual)\b/gi,
  },
];

export interface PolicyCheckResult {
  isClean: boolean;
  reasons: string[];
  matches: string[];
}

export function checkAntiMisleadPolicy(
  text: string,
  options?: {isMail?: boolean}
): PolicyCheckResult {
  if (!text || !text.trim()) {
    return {isClean: true, reasons: [], matches: []};
  }

  const reasons = new Set<string>();
  const matches = new Set<string>();
  const activeRules = [
    ...MEETUP_PATTERNS,
    ...CONTACT_EXCHANGE_PATTERNS,
    ...RESTRICTED_AND_GIFT_PATTERNS,
    ...(options?.isMail ? [] : FALSE_PROMISE_PATTERNS),
  ];

  for (const rule of activeRules) {
    const found = text.match(rule.regex);
    if (found && found.length > 0) {
      reasons.add(rule.label);
      for (const item of found) {
        const cleaned = item.trim();
        if (cleaned) matches.add(cleaned);
      }
    }
  }

  return {
    isClean: matches.size === 0,
    reasons: Array.from(reasons),
    matches: Array.from(matches),
  };
}

const ESCALATION_RULES: Array<{label: string; regex: RegExp}> = [
  {
    label: 'Underage / minor claim',
    regex: /\b(?:i\s*am|i['’]?m|im)\s*(?:only\s*)?(?:1[0-7]|[5-9])\b|\bunder\s*18\b|\bunderage\b/i,
  },
  {
    label: 'Self-harm / crisis indicator',
    regex: /\b(kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]*harm)\b/i,
  },
  {
    label: 'Legal threat / chargeback / fraud claim',
    regex: /\b(lawsuit|sue\s+you|my\s+lawyer|police\s+report|chargeback|fraud\s+department|report\s+(?:you|this\s+site)|scam(?:med|ming)?\s+me)\b/i,
  },
  {
    label: 'Blackmail / extortion / threat',
    regex: /\b(blackmail|extort(?:ion)?|leak\s+your|threaten(?:ing)?\s+you|hurt\s+you)\b/i,
  },
];

export function detectEscalationForHumanReview(text: string): {
  needsHumanReview: boolean;
  reasons: string[];
} {
  if (!text || !text.trim()) {
    return {needsHumanReview: false, reasons: []};
  }
  const reasons: string[] = [];
  for (const rule of ESCALATION_RULES) {
    if (rule.regex.test(text)) {
      reasons.push(rule.label);
    }
  }
  return {
    needsHumanReview: reasons.length > 0,
    reasons,
  };
}
