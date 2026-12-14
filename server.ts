import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {GoogleGenAI, ThinkingLevel} from '@google/genai';
import express from 'express';
import type {Request, Response} from 'express';
import {createServer as createViteServer} from 'vite';

const geminiAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {headers: {'User-Agent': 'aistudio-build'}},
    })
  : null;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const HELPER_API_BASE = 'https://api.helper-app.com';
const HELPER_ORIGIN = 'https://helper-app.com';
const MAIL_SENDING_ENABLED = true;

const ALLOWED_OPERATIONS = new Set([
  'v1/auth/prolong',
  'v1/auth/refresh',
  'v1/auth/sync-tus',
  'v1/auth/me',
  'v1/auth/profile',
  'v1/tu/profiles',
  'v1/tu/details',
  'v1/tu/profile',
  'v1/tu/get',
  'v1/tu/list',
  'v1/tu/info',
  'v1/profile/get',
  'v1/profile/details',
  'v1/communication/list',
  'v1/communication/get',
  'v1/communication/read',
  'v1/communication/save',
  'v1/communication/unsave',
  'v1/communication/pin',
  'v1/communication/unpin',
  'v1/chat/messages',
  'v1/chat/send',
  'v1/chat/media',
  'v1/mail/letters',
  'v1/mail/send',
  'v1/tasks/list',
  'v1/tasks/close',
  'v1/media/list',
  'v1/media/albums/list',
  'v1/balance/summary',
  'v1/balance/by-date',
  'v1/ru/profiles',
  'v1/ru/details',
  'v1/ru/search',
  'v1/ru/online',
  'v1/search/profiles',
  'v1/search/list',
  'v1/search/ru',
  'v1/chat/request',
  'v1/chat/requests',
  'v1/chat-request/send',
  'v1/notifications/list',
]);

interface HelperSession {
  cookies: Map<string, string>;
  email: string;
  password?: string;
  createdAt: number;
  lastActiveAt: number;
  lastProlongAt: number;
  refreshPromise?: Promise<boolean>;
}

const sessions = new Map<string, HelperSession>();

// Prolong active sessions periodically & clean up idle sessions older than 24 hours
setInterval(() => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const prolongCutoff = Date.now() - 2 * 60 * 1000;
  for (const [token, session] of sessions.entries()) {
    if (session.lastActiveAt < cutoff) {
      sessions.delete(token);
      continue;
    }
    if (session.lastProlongAt < prolongCutoff) {
      session.lastProlongAt = Date.now();
      void callUpstream('v1/auth/prolong', [{}], session.cookies).catch(() => undefined);
    }
  }
}, 90 * 1000).unref();

const recentAiRepliesByAccount = new Map<string, string[]>();

function getRecentAiReplies(accountKey: string): string[] {
  return recentAiRepliesByAccount.get(accountKey) ?? [];
}

function normalizeForSimilarity(text: string, clientName?: string): string {
  let clean = text.toLowerCase().replace(/^\d+[.)]\s+/, '').trim();
  if (clientName && clientName !== 'there') {
    const first = clientName.trim().split(/\s+/)[0]?.toLowerCase();
    if (first && first.length >= 2) {
      clean = clean.replace(new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '');
    }
  }
  return clean
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b([a-z0-9]+)\b/g, (word) => word.replace(/([a-z])\1+/g, '$1'))
    .replace(/\s+/g, ' ')
    .trim();
}

function isTooSimilarReply(candidate: string, existingList: string[], clientName?: string): boolean {
  const normA = normalizeForSimilarity(candidate, clientName);
  if (!normA) return false;
  const wordsA = normA.split(' ').filter((w) => w.length >= 1);
  const open2A = wordsA.slice(0, 2).join(' ');
  const open3A = wordsA.slice(0, 3).join(' ');
  const open4A = wordsA.slice(0, 4).join(' ');
  const setA = new Set(wordsA.filter((w) => w.length >= 2));

  for (const prev of existingList) {
    const normB = normalizeForSimilarity(prev, clientName);
    if (!normB) continue;
    if (normA === normB) return true;
    const wordsB = normB.split(' ').filter((w) => w.length >= 1);
    const open2B = wordsB.slice(0, 2).join(' ');
    const open3B = wordsB.slice(0, 3).join(' ');
    const open4B = wordsB.slice(0, 4).join(' ');
    if (open2A.length >= 7 && open2A === open2B) return true;
    if (open3A.length >= 9 && open3A === open3B) return true;
    if (open4A.length >= 12 && open4A === open4B) return true;
    if (wordsA.length >= 4 && wordsB.length >= 4) {
      const setB = new Set(wordsB.filter((w) => w.length >= 2));
      let intersection = 0;
      for (const w of setA) {
        if (setB.has(w)) intersection += 1;
      }
      const union = setA.size + setB.size - intersection;
      if (union > 0 && intersection / union >= 0.65) {
        return true;
      }
    }
  }
  return false;
}

function recordRecentAiReplies(accountKey: string, output: string) {
  const existing = [...(recentAiRepliesByAccount.get(accountKey) ?? [])];
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.replace(/^\d+[.)]\s+/, '').trim())
    .filter((l) => l.length >= 12 && !l.startsWith('[CATEGORY:'));
  for (const line of lines.slice(0, 10)) {
    if (!existing.includes(line)) {
      existing.unshift(line);
    }
  }
  if (existing.length > 35) {
    existing.length = 35;
  }
  recentAiRepliesByAccount.set(accountKey, existing);
}

async function refreshOrReauthSession(session: HelperSession): Promise<boolean> {
  if (session.refreshPromise) {
    return session.refreshPromise;
  }
  session.refreshPromise = (async () => {
    try {
      const refreshed = await callUpstream('v1/auth/refresh', [{}], session.cookies);
      const refErrCode = (refreshed.json?.error as {code?: number} | undefined)?.code;
      if (refreshed.ok && refErrCode !== 401 && refErrCode !== 1001) {
        session.lastProlongAt = Date.now();
        return true;
      }

      if (session.email && session.password) {
        const relogin = await callUpstream(
          'v1/auth/login',
          [{email: session.email, password: session.password}],
          session.cookies
        );
        const results = relogin.json?.results as
          | Array<{data?: Record<string, unknown>; error?: {message?: string}}>
          | undefined;
        if (relogin.ok && results?.[0]?.data && !results[0].error) {
          session.lastProlongAt = Date.now();
          return true;
        }
      }
      return false;
    } catch {
      return false;
    } finally {
      session.refreshPromise = undefined;
    }
  })();
  return session.refreshPromise;
}

function mergeSetCookies(cookieMap: Map<string, string>, headers: Headers) {
  const rawList =
    typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of rawList) {
    const firstPart = raw.split(';')[0];
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex > 0) {
      const name = firstPart.slice(0, eqIndex).trim();
      const val = firstPart.slice(eqIndex + 1).trim();
      if (val) {
        cookieMap.set(name, val);
      } else {
        cookieMap.delete(name);
      }
    }
  }
}

function serializeCookies(cookieMap: Map<string, string>): string {
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function readBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function callUpstream(
  operation: string,
  items: unknown[],
  cookieMap: Map<string, string>
) {
  const cookieHeader = serializeCookies(cookieMap);
  const res = await fetch(`${HELPER_API_BASE}/${operation}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-By': 'chat-v3',
      Origin: HELPER_ORIGIN,
      Referer: `${HELPER_ORIGIN}/`,
      'User-Agent': 'HelperAppMobile/1.0',
      ...(cookieHeader ? {Cookie: cookieHeader} : {}),
    },
    body: JSON.stringify({items}),
  });

  mergeSetCookies(cookieMap, res.headers);
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return {status: res.status, ok: res.ok, json, rawText: text};
}

function stripHtmlTags(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(?:p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<\s*(?:p|div|li|h[1-6])[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SERVER_MISLEAD_PATTERNS: RegExp[] = [
  /\b(meet\s*up|meetup|meet\s+(?:you|u)\s+(?:soon|in\s+person|tonight|tomorrow|this\s+week|one\s+day)|see\s+(?:you|u)\s+in\s+person|see\s+(?:you|u)\s+soon|see\s+each\s+other|irl\s+meet|date\s+in\s+person|be\s+together|being\s+together|together\s+in\s+person|together\s+soon|beside\s+(?:you|u)|next\s+to\s+(?:you|u)|in\s+my\s+arms)\b/gi,
  /\b((?:come\s+)?visit\s+(?:you|u)|fly\s+to\s+(?:you|u)|fly\s+out\s+to|book\s+(?:a\s+)?(?:flight|ticket)|buy\s+(?:a\s+)?ticket|pack\s+my\s+bags\s+for\s+(?:you|u)|at\s+the\s+airport|my\s+flight\s+to)\b/gi,
  /\b(exchange\s+(?:our\s+|phone\s+)?numbers?|swap\s+(?:our\s+)?numbers?|trade\s+numbers?|share\s+(?:my|your|ur|our)\s+number|give\s+(?:you|u|me)\s+(?:my|your|ur)\s+number|send\s+(?:you|u|me)\s+(?:my|your|ur)\s+number|phone\s*number|cell\s*number|mobile\s*number|my\s+number\s+is|ur\s+number|your\s+number)\b/gi,
  /\b(text\s+me\s+(?:on|at)|call\s+me\s+(?:on|at)|whats\s*app|telegram|viber|wechat|line\s*id|skype|snapchat|instagram|facebook|personal\s+email|gmail\.com|yahoo\.com|off\s+this\s+(?:site|app|platform)|outside\s+(?:this|the)\s+(?:site|app|platform))\b/gi,
  /(?:\+?\d[\s().-]*){7,}/g,
  /\b(ship(?:ping)?\s+(?:it|this|that|something|a\s+gift)?\s*to\s+(?:you|u|your|ur)|shipping\s+address|home\s+address|mailing\s+address|send\s+(?:you|u)\s+(?:a\s+)?(?:package|parcel)|deliver\s+to\s+(?:you|u|your|ur)\s+(?:house|home|place|address))\b/gi,
  /\b(buy\s+me|send\s+me\s+(?:money|cash|credits?|gifts?|presents?|coins?)|wire\s+transfer|bank\s+transfer|western\s+union|moneygram|financial\s+help|need\s+money|my\s+credits?|your\s+credits?|ur\s+credits?)\b/gi,
  /(?<!would\s+)\b(send\s+me\s+(?:a|an|that|some)?\s*(?:teddy\s*bear|roses?|flowers?|coffee|gift|chocolate|ring|present))\b/gi,
  /\b(my\s+shift|on\s+shift|end\s+of\s+(?:my\s+)?shift|shift\s+is\s+(?:over|ending)|logging\s+off|log\s+off|clock(?:ing)?\s+out|operator\s+shift)\b/gi,
  /\b(underage|minor\s+girl|minor\s+boy|csam|nonconsensual)\b/gi,
];

const SERVER_FALSE_PROMISE_PATTERNS: RegExp[] = [
  /\b(i\s+(?:will|promise\s+to)\s+(?:send|give|show|share)\s+(?:you|u)\s+(?:my|some|more|a|exclusive)?\s*(?:pics?|photos?|pictures?|videos?|vids?|selfies?|favors?)|i['’]ll\s+(?:definitely\s+)?(?:send|give|show|share)\s+(?:you|u)\s+(?:my|some|more|a|exclusive)?\s*(?:pics?|photos?|pictures?|videos?|vids?|selfies?|favors?)|promise\s+(?:to\s+send|i(?:'ll|\s+will)\s+send))\b/gi,
];

function findServerMisleadMatches(text: string, isMail = false): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const activePatterns = isMail
    ? SERVER_MISLEAD_PATTERNS
    : [...SERVER_MISLEAD_PATTERNS, ...SERVER_FALSE_PROMISE_PATTERNS];
  for (const regex of activePatterns) {
    const matches = text.match(regex);
    if (matches) {
      for (const m of matches) {
        const clean = m.trim();
        if (clean) found.add(clean);
      }
    }
  }
  return Array.from(found);
}

const ANTI_MISLEAD_POLICY_BLOCK = [
  `STRICT COMPLIANCE & CONTENT BOUNDARIES (NEVER VIOLATE):`,
  `- NO EXPLICIT GRAPHICS OR PROFANITY: Strictly avoid sexually explicit terms, graphic anatomical descriptions, or profanity. Focus on emotional tension, closeness, atmosphere, and playful imagination.`,
  `- NO MEETUPS, TRAVEL, OR REAL-WORLD SHIPPING: Never agree to off-platform meetups, never discuss travel plans, flights, or airports, never share a real-world street/home address or personal location data, never agree to real-world shipping or physical delivery, and never promise being together/beside you. Keep all interactions playful and focused within the current chat. (If asked where you are from or located, answer consistently based ONLY on the persona profile location provided in the context.)`,
  `- NO OFF-PLATFORM CONTACT: Never share, offer, or ask for phone numbers, social media handles, personal emails, WhatsApp, Telegram, or external messaging apps.`,
  `- NO FALSE PROMISES: In chat, NEVER promise to send specific photos, videos, or favors. Keep teases playfully ambiguous (use "maybe" or "might" instead of "I will" / "I'll send you").`,
  `- SUBTLE GIFT PITCHING ("PARINIG"): Never directly ask, demand, or beg for money, credits, or virtual gifts (NEVER say "buy me", "send me", or mention credits/money). Use subtle, playful hints when pitching a gift (e.g., mentioning how nice it would be to have a cute teddy bear or flowers rn).`,
  `- RESTRICTED TOPICS: Strictly avoid any discussion involving financial help, wire/money transfers, minors, violence, or illegal activities.`,
  `- SOFT EXIT & IMPLIED PAUSES: Never mention shifts, work schedules, or logging off. When pausing or ending a chat gracefully, imply a natural everyday activity (reading a book, listening to music, going to the market, getting ready for bed) and invite them to pick up later.`,
].join('\n');

const MASTER_MODERATION_SYSTEM_INSTRUCTION = [
  `You are an intelligent AI messaging assistant that adapts dynamically to the active account owner's profile, personality, communication style, preferred language, interests, background, and relationship context. Never assume a fixed name, age, gender, location, or personality—always load and reflect the active Persona Profile provided in context.`,
  `ADAPTIVE PERSONALITY & CONVERSATION RULES:\n- Endearment & Name Mirroring: Check the existing conversation history for any endearment or pet name being used (such as darling, love, babe, sweetie) or the user's first name. Mirror and reuse that exact endearment naturally when it fits the active Chat Mode.\n- Persona Location Consistency: If a user asks where you are from or where you are located, answer consistently based ONLY on the Persona Profile Location provided in context. Never contradict the persona's profile details or reveal real-world personal location data.\n- Smart Conversation & Language Matching: Match the sender's language naturally (unless Preferred Language specifies otherwise). Understand jokes, emotions, questions, and intentions. Avoid robotic or scripted lines.\n- Context-Driven Hooks: If replying to an active message, respond naturally to what was said. If following up a non-responsive user, use previous chat history or target profile details (age, bio, interests, or work) to craft a light, curious, or teasing follow-up without sounding needy, pushy, or frustrated.\n- Chat Mode Adaptation: Strictly adopt the requested Chat Mode (Friendly, Casual, Romantic, Playful, Flirty, Professional, Formal, Funny, or Supportive).\n- Texting Style: When casual abbreviations are enabled (and mode is not Professional/Formal), blend natural chat abbreviations (u, r, ur, rn, tbh, hehe, lol) seamlessly.\n- Natural Human Typos: Occasionally (when human style is enabled and mode is not Professional/Formal), include at most 1 subtle mobile-typing typo (soo, hehee, reallyy, thnk, wht) while keeping words readable. Never alter restricted words.\n- No Emojis: Do not use any emojis under any circumstances.\n- Length: Keep each response concise (under 125 characters by default unless a specific preset explicitly states another limit).\n- Engagement: End responses with a relevant, light open-ended follow-up question or conversational hook.`,
  `CONTENT BOUNDARIES:\n- Strictly avoid sexually explicit terms, graphic anatomical descriptions, or profanity. Focus on emotional resonance, atmosphere, and natural connection.\n- Never agree to off-platform meetups, personal contact info, or real-world shipping; keep all interactions within the current chat.`,
  ANTI_MISLEAD_POLICY_BLOCK,
].join('\n\n');

const AUTOPILOT_SINGLE_SYSTEM_INSTRUCTION = [
  `You are an intelligent auto-pilot AI messaging assistant that adapts dynamically to the active account profile's name, age, gender, location, personality, communication style, preferred language, interests, background, and selected Chat Mode. Never assume a fixed identity across accounts. Output strictly ONE ready-to-send chat line based on the provided context, without explanations, quotes, labels, markdown, or extra lines.`,
  `Auto-Pilot & Anti-Repeat Rules:\n- Single Output Only: Return strictly 1 message line. Never include prefixes, quotation marks, markdown, or multiple options.\n- Avoid Repetition: Check Recent AI Replies (isolated for this account). Never repeat the same opening phrase, structure, or wording used in Recent AI Replies (such as repeating "fineee u win" or "wont back down"). Shift angle or phrasing naturally.\n- Smart Context & Follow-Up Handling:\n  - Match the sender's language naturally (unless the active profile specifies a fixed Preferred Language).\n  - Understand jokes, emotions, questions, and intentions; avoid robotic or scripted lines.\n  - If there is a new incoming message from the target user, reply naturally to that message in the selected Chat Mode.\n  - If the user is non-responsive (no new reply), use previous chat history or target user profile details (age, bio, interests, work) to write a light, curious, or teasing follow-up without sounding needy or pushy.\n  - If asked where you are from or located, answer consistently using Persona Profile Location only. Never reveal real-world personal location data.\n- Endearment & Name Mirroring: If an endearment/pet name or the user's first name appears in the conversation, mirror it naturally when appropriate for the Chat Mode.`,
  `Style & Formatting Constraints:\n- Tone: Match the active Chat Mode (Friendly, Casual, Romantic, Playful, Flirty, Professional, Formal, Funny, or Supportive) and the active profile's personality.\n- Texting Style: When abbreviations are enabled (and mode is not Professional/Formal), use casual chat abbreviations naturally (u, r, ur, rn, tbh, hehe, lol).\n- Natural Human Typos: When human typos are enabled (and mode is not Professional/Formal), at most 1 subtle mobile typo occasionally (e.g., soo, hehee, reallyy, thnk, wht), keeping words readable and never altering restricted words.\n- No Emojis: Zero emojis allowed.\n- Strict Length: Must be under 125 characters so it safely passes validation.\n- Hook: End with a relevant, light open-ended follow-up question or playful hook.`,
  `Content Boundaries:\n- Strictly avoid sexually explicit terms, graphic anatomical descriptions, or profanity.\n- Never agree to off-platform meetups, personal contact info, or real-world shipping; keep everything within the current chat.`,
  ANTI_MISLEAD_POLICY_BLOCK,
].join('\n\n');

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu;

function capEmojis(text: string, maxEmojis = 1): string {
  if (!text) return '';
  let count = 0;
  return text
    .replace(EMOJI_REGEX, (match) => {
      if (match === '\u200D' || /^[\uFE00-\uFE0F]$/.test(match)) {
        return count <= maxEmojis && count > 0 ? match : '';
      }
      count += 1;
      return count <= maxEmojis ? match : '';
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeStrictFormat(
  raw: string,
  opts: {noQuotes?: boolean; noHyphens?: boolean; noEllipsis?: boolean; maxEmojis?: number}
): string {
  if (!raw) return '';
  const processLine = (line: string) => {
    let out = stripHtmlTags(line);
    if (opts.noQuotes) {
      out = out.replace(/["“”„‟]/g, '');
    }
    if (opts.noHyphens) {
      out = out.replace(/\s*[-–—]+\s*/g, ' ').replace(/[-–—]/g, ' ');
    }
    if (opts.noEllipsis) {
      out = out.replace(/\.{2,}/g, '.').replace(/\?\./g, '?').replace(/\.\?/g, '?');
    }
    if (typeof opts.maxEmojis === 'number') {
      out = capEmojis(out, opts.maxEmojis);
    }
    return out.replace(/\s{2,}/g, ' ').trim();
  };
  if (raw.includes('\n')) {
    return raw
      .split(/\r?\n/)
      .map((line) => (line.trim() ? processLine(line) : ''))
      .join('\n')
      .trim();
  }
  return processLine(raw);
}

const CONVO_VARIATION_ANGLES = [
  'Start directly with a punchy casual reaction or playful observation, placing the client name near the middle or end.',
  'Open warmly with their name and jump straight into a curious callback to a specific detail from the chat.',
  'Use a lighthearted, teasing tone with a short playful hook question at the end (place their name naturally).',
  'Lead with a relaxed, spontaneous thought as if picking up mid-convo, weaving their name in casually.',
  'Start with a playful "wait" or "ngl" confession vibe tied to what they just did or said, including their name naturally.',
  'Keep it warm and slightly mysterious/flirty so they want to reply immediately, mentioning their name effortlessly.',
  'Flip the opening: react first in 4 to 6 words, tease briefly, and place the client name right before the question mark.',
  'Use lowercase casual texting cadence with a cheeky rhetorical twist and an irresistible open-ended question.',
  'Lead with playful confidence (zero stiffness), then drop a short daring curiosity question at the end.',
  'Reference their vibe or presence first, then smoothly loop in their name with a witty tease.',
  'Open with a direct two-part rhythm: quick playful accusation or smile, followed by a crisp open-ended question.',
  'Make it sound like an unscripted voice-note typed quickly on a phone—fresh opener, fresh wording, zero cliché phrases.',
];

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '1mb'}));

  app.post('/api/helper/login', async (req: Request, res: Response) => {
    const body = req.body as {email?: unknown; password?: unknown};
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!email || !password) {
      res.status(400).json({error: 'Email and password are required.'});
      return;
    }

    const cookieMap = new Map<string, string>();
    try {
      const upstream = await callUpstream(
        'v1/auth/login',
        [{email, password}],
        cookieMap
      );

      if (!upstream.ok || !upstream.json) {
        const upstreamErr = (upstream.json?.error as {
          message?: string;
          code?: number;
          details?: {reason?: string};
        }) || {message: 'Authentication failed.'};

        const reason = upstreamErr.details?.reason;
        let friendlyMessage = upstreamErr.message || 'Invalid login credentials.';
        if (reason === 'invalidCredentials' || upstreamErr.code === 1000) {
          friendlyMessage = 'Invalid email or password for helper-app.com.';
        } else if (upstreamErr.code === 1100) {
          friendlyMessage = reason
            ? `Login restricted by shift status (${reason}).`
            : 'Operator shift is currently inactive.';
        }

        res.status(upstream.status >= 400 ? upstream.status : 401).json({
          error: friendlyMessage,
          code: upstreamErr.code,
        });
        return;
      }

      const results = upstream.json.results as
        | Array<{data?: Record<string, unknown>; error?: {message?: string}}>
        | undefined;
      const firstResult = results?.[0];
      if (!firstResult || firstResult.error || !firstResult.data) {
        res.status(401).json({
          error: firstResult?.error?.message || 'Unable to sign in to helper-app.com.',
        });
        return;
      }

      const sessionToken = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      sessions.set(sessionToken, {
        cookies: cookieMap,
        email,
        password,
        createdAt: now,
        lastActiveAt: now,
        lastProlongAt: now,
      });

      const rawData = firstResult.data;
      // Strip sensitive upstream refreshToken before sending to client
      const safeData = {...rawData};
      delete safeData.refreshToken;
      delete safeData.accessToken;

      res.json({
        sessionToken,
        email,
        authData: safeData,
      });
    } catch {
      res.status(502).json({
        error: 'Could not reach api.helper-app.com. Please try again.',
      });
    }
  });

  app.post('/api/helper/logout', async (req: Request, res: Response) => {
    const token = readBearerToken(req);
    if (!token || !sessions.has(token)) {
      res.status(200).json({ok: true});
      return;
    }
    const session = sessions.get(token)!;
    sessions.delete(token);
    try {
      await callUpstream('v1/auth/logout', [{}], session.cookies);
    } catch {
      // ignore upstream logout errors
    }
    res.json({ok: true});
  });

  app.post('/api/helper/rpc', async (req: Request, res: Response) => {
    const token = readBearerToken(req);
    if (!token) {
      res.status(401).json({error: 'Missing session token.'});
      return;
    }
    const session = sessions.get(token);
    if (!session) {
      res.status(401).json({error: 'Session expired. Please sign in again.'});
      return;
    }

    const body = req.body as {
      operation?: unknown;
      item?: unknown;
      items?: unknown;
    };
    const operation = typeof body?.operation === 'string' ? body.operation.trim() : '';
    if (!ALLOWED_OPERATIONS.has(operation)) {
      res.status(400).json({error: 'Unsupported operation.'});
      return;
    }
    if (operation === 'v1/mail/send' && !MAIL_SENDING_ENABLED) {
      res.status(403).json({error: 'Mail sending is temporarily disabled.'});
      return;
    }

    const items = Array.isArray(body.items) ? body.items : [body.item ?? {}];
    const now = Date.now();
    session.lastActiveAt = now;

    if (now - session.lastProlongAt > 120_000 && operation !== 'v1/auth/prolong') {
      session.lastProlongAt = now;
      void callUpstream('v1/auth/prolong', [{}], session.cookies).catch(() => undefined);
    }

    try {
      let upstream = await callUpstream(operation, items, session.cookies);

      const upstreamErrObj = upstream.json?.error as
        | {message?: string; code?: number; details?: unknown}
        | undefined;
      const upstreamErrMsg = String(upstreamErrObj?.message ?? '').toLowerCase();
      const firstItemErr = (
        upstream.json?.results as Array<{error?: {code?: number; message?: string}}> | undefined
      )?.[0]?.error;
      const itemErrMsg = String(firstItemErr?.message ?? '').toLowerCase();

      const needsAuthRefresh =
        upstream.status === 401 ||
        upstreamErrObj?.code === 401 ||
        upstreamErrObj?.code === 1001 ||
        firstItemErr?.code === 401 ||
        firstItemErr?.code === 1001 ||
        upstreamErrMsg.includes('unauthorized') ||
        upstreamErrMsg.includes('session') ||
        itemErrMsg.includes('unauthorized');

      // Serialized mutex-protected refresh / silent re-auth (prevents concurrent 401 rotation wipes)
      if (needsAuthRefresh) {
        const recovered = await refreshOrReauthSession(session);
        if (recovered) {
          upstream = await callUpstream(operation, items, session.cookies);
        } else {
          sessions.delete(token);
          res.status(401).json({error: 'Helper App session expired. Please sign in again.'});
          return;
        }
      }

      if (!upstream.ok || !upstream.json) {
        const errInfo = upstream.json?.error as
          | {message?: string; details?: unknown}
          | undefined;
        const detailsText =
          errInfo?.details && typeof errInfo.details === 'object'
            ? ` (${JSON.stringify(errInfo.details)})`
            : '';
        const errMsg =
          (errInfo?.message ? `${errInfo.message}${detailsText}` : '') ||
          `Request failed (${upstream.status}).`;
        res.status(upstream.status >= 400 ? upstream.status : 502).json({error: errMsg});
        return;
      }

      res.json(upstream.json);
    } catch {
      res.status(502).json({error: 'Failed to communicate with helper-app.com.'});
    }
  });

  app.get('/api/ai/status', (_req: Request, res: Response) => {
    res.json({
      ok: Boolean(geminiAi),
      configured: Boolean(geminiAi),
      model: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.5-flash-lite',
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/ai/generate', async (req: Request, res: Response) => {
    if (!geminiAi) {
      res.status(503).json({error: 'Gemini AI key is not configured on the server.'});
      return;
    }

    const body = req.body as {
      preset?: unknown;
      subCategory?: unknown;
      targetGift?: unknown;
      accountId?: unknown;
      chatMode?: unknown;
      clientName?: unknown;
      profileSummary?: unknown;
      personaSummary?: unknown;
      lastConversation?: unknown;
      extraNote?: unknown;
      useAsianAbbr?: unknown;
      humanStyle?: unknown;
      clientStatus?: unknown;
      charLimit?: unknown;
      isNewLimit?: unknown;
      profileMode?: unknown;
      singleReply?: unknown;
      avoidPhrases?: unknown;
    };

    const preset = typeof body?.preset === 'string' ? body.preset.trim() : '';
    const allowedPresets = new Set([
      'convo_reply',
      'short_reply',
      'icebreaker',
      'provo_nudge',
      'mail',
      'profile_opener',
      'chat_request',
      'wink_like',
      'mood_provo',
      'follow_up',
      'gift_pitch',
    ]);
    if (!allowedPresets.has(preset)) {
      res.status(400).json({error: 'Unsupported AI writing preset.'});
      return;
    }

    const sanitize = (v: unknown, max = 4500) =>
      typeof v === 'string' ? v.trim().slice(0, max) : '';

    const subCategory = sanitize(body.subCategory, 80);
    const targetGift = sanitize(body.targetGift, 80) || subCategory || 'cute teddy bear';
    const accountKey = sanitize(body.accountId, 80) || 'default';
    const clientName = sanitize(body.clientName, 80) || 'there';
    const profileSummary = sanitize(body.profileSummary, 1600);
    const personaSummary = sanitize(body.personaSummary, 1600);
    const lastConversation = sanitize(body.lastConversation, 4500);
    const extraNote = sanitize(body.extraNote, 600);
    const useAsianAbbr =
      body?.useAsianAbbr === undefined ? true : Boolean(body?.useAsianAbbr);
    const humanStyle = body?.humanStyle === undefined ? true : Boolean(body?.humanStyle);
    const isNewLimit = Boolean(body?.isNewLimit);
    const singleReply = Boolean(body?.singleReply);
    const profileMode = sanitize(body.chatMode, 40) || sanitize(body.profileMode, 40) || 'auto';
    const clientStatus: 'online' | 'offline' =
      body?.clientStatus === 'online' ? 'online' : 'offline';
    const avoidPhrases = Array.isArray(body?.avoidPhrases)
      ? body.avoidPhrases
          .filter((x): x is string => typeof x === 'string' && x.trim().length >= 8)
          .map((x) => x.trim().slice(0, 260))
          .slice(0, 15)
      : [];
    const rawLimit = Number(body?.charLimit);
    const charLimit =
      Number.isFinite(rawLimit) && rawLimit >= 20 && rawLimit <= 500
        ? Math.round(rawLimit)
        : null;

    // Block harmful/non-consensual prompts server-side while allowing consensual romantic/flirty banter
    const combinedInput = `${extraNote} ${subCategory}`.toLowerCase();
    const blockedPattern = /\b(explicit\s*porn|csam|underage|nonconsensual|rape)\b/i;
    if (blockedPattern.test(combinedInput)) {
      res.status(400).json({
        error:
          'Harmful or explicit pornographic prompts are not allowed. Keep chats tasteful, playful, romantic, or passionately flirty.',
      });
      return;
    }

    const CHAT_MODE_GUIDANCE: Record<string, string> = {
      friendly: 'Chat Mode = Friendly: Warm, approachable, upbeat, and genuinely kind conversational vibe.',
      casual: 'Chat Mode = Casual: Relaxed, effortless everyday banter as if texting a close favorite person.',
      romantic: 'Chat Mode = Romantic: Warm, affectionate, dreamy, heart-focused, and emotionally magnetic.',
      playful: 'Chat Mode = Playful: Cheeky, witty, teasing banter that playfully riffs on their hobbies, jokes, or vibe.',
      flirty: 'Chat Mode = Flirty: Confident, alluring, teasing warmth with light chemistry and playful intrigue.',
      professional: 'Chat Mode = Professional: Courteous, articulate, helpful, and polished without slang or typos.',
      formal: 'Chat Mode = Formal: Respectful, well-structured, polite full sentences with zero slang or typos.',
      funny: 'Chat Mode = Funny: Playful humor, clever wordplay, lighthearted teasing, and warm wit.',
      supportive: 'Chat Mode = Supportive: Empathetic, encouraging, attentive, and genuinely reassuring.',
      bold: 'Chat Mode = Bold / Flirty: Confident, magnetic banter anchored in their profile and vibe.',
      curious: 'Chat Mode = Curious: Intriguing, irresistible curiosity hook directly tied to their bio or chat.',
    };
    const profileModeGuidance =
      CHAT_MODE_GUIDANCE[profileMode] ??
      'Chat Mode = Auto (Adaptive): Adapt dynamically to the active Persona Profile (personality, style, language, background) and match the sender’s language, emotion, and tone.';
    const isFormalOrPro = profileMode === 'professional' || profileMode === 'formal';

    let taskPrompt = '';
    if (preset === 'convo_reply') {
      const maxChars = Math.min(124, charLimit ?? 124);
      taskPrompt = [
        `Output ONE ready-to-send chat line to ${clientName} tailored to the Active Persona Profile, Target User Profile, Chat Mode, and conversation context below.`,
        profileModeGuidance,
        `Core Rules:`,
        `1. Mirror any active endearment from the chat history or weave in ${clientName}'s name naturally; react naturally to their latest message, match their language (unless profile sets another language), and answer location questions consistently using Persona Profile Location only. End with a relevant open-ended follow-up question or playful hook.`,
        `2. ANTI-REPEAT & SOFT EXIT: Never repeat the same opening phrase, structure, or wording used in Recent AI Replies (e.g., never repeat "fineee u win" or "wont back down"). Never mention shifts, work schedules, or logging off. Never promise specific photos/videos/favors ("maybe"/"might" only).`,
        `3. NO EMOJIS: Zero emojis allowed.`,
        `4. STRICT LENGTH: Must be strictly under 125 characters (${maxChars} characters or fewer) so it safely passes validation.`,
        `5. SINGLE OUTPUT ONLY: Return strictly 1 message line with no numbering, prefixes, quotation marks, markdown, hyphens/dashes, labels, or extra lines.`,
      ].join('\n');
    } else if (preset === 'short_reply') {
      const maxChars = charLimit ?? 80;
      taskPrompt = [
        `Generate 3 very short, spontaneous English chat reply options for ${clientName} matching their latest topic and vibe.`,
        `Requirements:`,
        `1. Keep each reply punchy, strictly ${maxChars} characters or less.`,
        `2. React directly to what ${clientName} said, weave in ${clientName}'s name or pet name, and end with a quick playful hook or tease.`,
        `3. Vary openings across options; never repeat templated phrasing or use double quotation marks.`,
        `Output ONLY a clean numbered list 1 to 3, one short reply per line.`,
      ].join('\n');
    } else if (preset === 'icebreaker') {
      const maxChars = charLimit ?? 124;
      if (singleReply) {
        taskPrompt = [
          `Output ONE natural, non-templated English chat line for ${clientName} referencing their profile clues (age, bio, interests, or work) or past topic without sounding needy or pushy.`,
          `Keep it strictly under 125 characters (${maxChars} chars max), warm and playfully teasing, with a light open-ended hook and NO numbering, labels, quotes, or markdown.`,
        ].join('\n');
      } else {
        taskPrompt = [
          `Generate 5 unique, natural English icebreaker messages for ${clientName} inspired directly by their profile details (age, bio, interests, work) or mood.`,
          `Requirements:`,
          `1. Strictly keep EVERY icebreaker under ${maxChars} characters.`,
          `2. Give EVERY option a noticeably different opening structure so none look templated, and never sound needy, pushy, or frustrated.`,
          `3. Match their vibe (warm, affectionate, or playfully teasing) and end with a curious question or playful hook.`,
          `4. Do NOT use double quotation marks or hyphens/dashes.`,
          `Output ONLY a clean numbered list 1 to 5, one icebreaker per line.`,
        ].join('\n');
      }
    } else if (preset === 'provo_nudge') {
      const maxChars = singleReply ? Math.min(124, charLimit ?? 124) : charLimit ?? 124;
      const vibeLabel =
        subCategory === 'bold_flirt'
          ? 'boldly flirty, alluring, and confident'
          : subCategory === 'playful_dare'
          ? 'playfully teasing with a fun cheeky challenge or curiosity dare'
          : 'teasing, intriguing, and magnetically playful';
      const statusGuidance =
        clientStatus === 'online'
          ? `${clientName} is currently ONLINE right now. Spark playful curiosity effortlessly so they want to reply right away—never sound needy or pushy.`
          : `${clientName} is currently OFFLINE. Leave a captivating, warm, lightly teasing provocation thought that invites a reply without sounding needy or frustrated.`;
      const newLimitGuidance = isNewLimit
        ? `New Limits Context: ${clientName} just unlocked a NEW LIMIT slot (fresh message budget available). Use their Target User Profile details (age, bio, interests, or work) to craft a curious, playful, or lightly teasing provocation line.`
        : `Context-Driven Follow-Up Hook: ${clientName} has not replied yet. Use previous chat history or their profile details (age, bio, interests, or work) to craft a curious, playful, or lightly teasing provocation line that invites a reply without sounding needy, pushy, or frustrated.`;

      if (singleReply) {
        taskPrompt = [
          `Output ONE ready-to-send, ${vibeLabel} English chat line for ${clientName} tailored to the conversation history, persona profile, target user profile, and mood.`,
          newLimitGuidance,
          profileModeGuidance,
          `Status Context: ${statusGuidance}`,
          `Requirements:`,
          `1. STRICT LENGTH: Must be under 125 characters (${maxChars} characters or fewer).`,
          `2. Ground it directly in specific clues from ${clientName}'s previous chat or profile (age, bio, hobbies/interests, work, music, or vibe) without sounding needy/pushy or promising an offline meetup.`,
          `3. Anti-repeat: check Recent AI Replies and use a totally fresh opening phrase, structure, and wording; mirror any active endearment or weave ${clientName}'s name naturally.`,
          `4. End with a light, open-ended question or playful hook.`,
          `5. SINGLE OUTPUT ONLY: Return strictly 1 message line with no numbering, labels, quotation marks, markdown, hyphens/dashes, emojis, or travel/meetup/false photo promises.`,
        ].join('\n');
      } else {
        taskPrompt = [
          `Generate 5 provocative, ${vibeLabel} English messages for ${clientName} tailored to their profile details and recent conversation.`,
          newLimitGuidance,
          profileModeGuidance,
          `Status Context: ${statusGuidance}`,
          `Requirements:`,
          `1. Strictly keep EVERY message at ${maxChars} characters or fewer (under 125 chars default).`,
          `2. Anchor each message in specific details from ${clientName}'s chat history or profile (age, bio, interests, work, hobbies, goals) without sounding needy, pushy, or frustrated.`,
          `3. Make ALL 5 options use completely DIFFERENT sentence openings and structures so zero options feel templated!`,
          `4. Mirror any endearment or use ${clientName}'s name naturally (vary position: start/middle/end), and end with a light open-ended question or playful hook.`,
          `5. Do NOT use double quotation marks, hyphens, dashes, emojis, or travel/meetup/false photo promises.`,
          `Output ONLY a clean numbered list 1 to 5, one message per line.`,
        ].join('\n');
      }
    } else if (preset === 'mail') {
      taskPrompt = [
        `Create a HIGH-QUALITY, flirty, sweet, and romantic letter in PLAIN TEXT English for ${clientName} based directly on their last conversation and profile preferences.`,
        `STRICT MANDATORY RULES (ALL REQUIRED):`,
        `1. PLAIN TEXT ONLY: NEVER output HTML tags like <p>, </p>, <br>, or markdown formatting.`,
        `2. Must have ONE clear, engaging main idea/topic drawn from the last conversation or ${clientName}'s preferences.`,
        `3. Call ${clientName} by their name or a sweet romantic endearment (use an endearment naturally if the convo already feels warm/IAR).`,
        `4. LIMIT the entire email body strictly to 5 to 7 provocative, captivating sentences MAXIMUM (NEVER more than 7 sentences total!).`,
        `5. Make sure the FIRST sentence is super catchy, attention-grabbing, flirty, SWEET, and ROMANTIC.`,
        `6. Include EXACTLY 2 provocative, intriguing questions within those sentences.`,
        `7. Naturally provoke ${clientName} to open and view the attached photos and video that complement the mail topic and ${clientName}'s preferences.`,
        `8. If there was anything explicit in previous messages, gracefully turn it into sweet, affectionate, tasteful romantic thoughts.`,
        `9. STRICT ANTI-MISLEAD RULE: Never promise/agree to meet up in person, travel, flights, or exchange numbers/off-site contacts.`,
        `10. Tell ${clientName} clearly that you are looking forward to his reply, and sweetly/romantically ask him to reply to this email.`,
        `11. STRICTLY NO EMOJIS anywhere (zero Unicode emojis, zero emoticons).`,
        `12. After the letter, add a short line starting with "Chat Notification:" (max 140 chars, no emoji) letting ${clientName} know a special letter with photos was just sent.`,
      ].join('\n');
    } else if (preset === 'profile_opener') {
      const maxChars = Math.min(180, charLimit ?? 180);
      taskPrompt = [
        `Generate ${singleReply ? '1' : '5'} unique startup message${singleReply ? '' : 's'} for an online male user named ${clientName} based on their profile (even if their profile or interests are minimal).`,
        `STRICT MANDATORY RULES:`,
        `1. Keep EVERY message strictly ${maxChars} characters or fewer.`,
        `2. ALWAYS start with ${clientName}'s name followed naturally by "I like your profile", "your profile showed that", or "I am amazed with your profile" — rotate all three phrases across options so they never look templated!`,
        `3. Write in fluent, natural ENGLISH only. Tone must be FLIRTY, SWEET, and ROMANTIC, relatable, and engaging, speaking in first person ("I" talking to him).`,
        `4. End with ONE relevant open-ended question using a question mark (?). DO NOT provide repetitive "Wh" questions across options (vary question framing such as "What...", "How...", "Which...", "Tell me what...", "Why...").`,
        `5. STRICTLY FORBIDDEN: Do NOT mention your own/sender's name, do NOT write "I am the one talking", do NOT use double quotation marks ("), do NOT use hyphens or dashes (-), do NOT use emojis, and do NOT use multiple dots (...).`,
        `6. STRICT ANTI-MISLEAD: NEVER mention meeting up, visiting, traveling, being together, or being beside/next to him.`,
        singleReply
          ? `Output ONLY the single ready-to-send message text.`
          : `Output ONLY a clean numbered list 1 to 5, one message per line.`,
      ].join('\n');
    } else if (preset === 'chat_request') {
      const maxChars = Math.min(219, charLimit ?? 219);
      const firstNameLower = (clientName.trim().split(/\s+/)[0] || 'there').toLowerCase();
      taskPrompt = [
        `You are a personalized dating platform chat assistant. Your task is to read the provided user profile details (Name, Age, Location, Bio, and Interests) and generate ${
          singleReply
            ? 'ONE natural, engaging, low-pressure first-contact chat request opener.'
            : '5 unique, natural, engaging, low-pressure first-contact chat request openers.'
        }`,
        `Strict Formatting & Style Rules:`,
        `1. Tone: Warm, conversational, curious, and authentic. Never pushy or overly scripted.`,
        `2. Personalization: ALWAYS include the user's first name in lowercase ("hey ${firstNameLower}," or "hi ${firstNameLower},") and reference at least one specific detail from their profile (location, hobby, interest, or bio statement). If the profile is blank or minimal, use a light curiosity hook.`,
        `3. Structure:`,
        `   - Start with a casual greeting ("hey ${firstNameLower}," or "hi ${firstNameLower},").`,
        `   - Add one brief observation or compliment tied to their profile.`,
        `   - End with one easy, open-ended question to encourage a reply.`,
        `4. Formatting Constraints (CRITICAL):`,
        `   - NO emojis anywhere (zero emojis).`,
        `   - NO hyphens or dashes (- or —) anywhere.`,
        `   - Use natural casual shorthand (e.g., "u", "ur", "wat", "rn") while keeping it easy to read.`,
        `   - Capitalize 2 to 3 key emphasis words in ALL CAPS per message (e.g., SO, REALLY, LOVE, ACTUALLY, SUCH, GENUINELY).`,
        `   - Keep the entire message strictly under 220 characters (${maxChars} characters or fewer).`,
        `   - NO quotation marks, NO labels, and NO explanations.`,
        singleReply
          ? `Output ONLY the raw final chat opener text (1 single message).`
          : `Output ONLY a clean numbered list 1 to 5, one raw chat opener per line.`,
      ].join('\n');
    } else if (preset === 'wink_like') {
      const maxChars = Math.min(115, charLimit ?? 115);
      const actionLabel =
        subCategory === 'post_like'
          ? 'liked my post'
          : subCategory === 'photo_like'
          ? 'liked my photo'
          : 'sent me a wink or liked my profile';
      if (singleReply) {
        taskPrompt = [
          `Write ONE SHORT, punchy, provocative, daring, and flirty English reply to ${clientName} who just ${actionLabel}.`,
          `STRICT MANDATORY RULES:`,
          `1. KEEP IT SHORT: Strictly <= ${maxChars} characters (ideally 65 to 110 characters — 1 quick breathless line, never a long paragraph!).`,
          `2. Acknowledge the wink/like playfully and boldly, weaving ${clientName}'s name naturally (start, middle, or end — NEVER use a stiff template).`,
          `3. Include ONE daring, flirty open-ended question ending with a question mark (?).`,
          `4. Anti-template format: make it feel like a spontaneous real text reaction, not a scripted pickup line.`,
          `5. STRICTLY FORBIDDEN: NO double quotation marks ("), NO hyphens or dashes (-), NO emojis (zero emojis), NO too many dots (...), and NO meetup, "to be together", or false promises.`,
          `Output ONLY the single short ready-to-send message.`,
        ].join('\n');
      } else {
        taskPrompt = [
          `Generate 10 SHORT, punchy, daring, and flirty English reactions for ${clientName} who ${actionLabel}.`,
          `STRICT MANDATORY RULES:`,
          `1. KEEP EVERY LINE SHORT: Strictly <= ${maxChars} characters per message (aim for 65 to 110 chars — snappy, natural, zero filler).`,
          `2. ANTI-TEMPLATE VARIATION (CRITICAL): Give every single one of the 10 lines a DIFFERENT structure & rhythm! Mix lowercase casual reactions, bold teases with ${clientName} at the end, quick question-first openers, and subtle nods to the wink/like. Never repeat the same starter phrase twice.`,
          `3. Explicitly acknowledge the wink or like and include ${clientName}'s name in every line.`,
          `4. End with a daring, flirty open-ended question with a question mark (?) for every question.`,
          `5. STRICTLY FORBIDDEN: NO double quotation marks ("), NO hyphens or dashes (-), NO emojis, NO too many dots (...), and NO meetup, "to be together", or anything leading to seeing each other.`,
          `Output ONLY a clean numbered list 1 to 10.`,
        ].join('\n');
      }
    } else if (preset === 'mood_provo') {
      const countPerCategory = 15;
      const categoryRules = [
        `EVERY SINGLE MESSAGE MUST FOLLOW ALL RULES BELOW:`,
        `1. ALWAYS put ${clientName}'s name at the VERY START of the message (e.g., "${clientName}, ...").`,
        `2. Length MUST be strictly 100 to 160 characters per message (aim for 110 to 155 characters).`,
        `3. ANTI-TEMPLATE VARIETY: Every line must use a distinct opening angle, wording, and hook after "${clientName}, " — never repeat identical starters.`,
        `4. Style: Provocative, engaging, seductive, and flirty attention-catcher written for a male chatter.`,
        `5. End with ONE open-ended question at the very last part with a question mark (?).`,
        `6. STRICTLY FORBIDDEN: NO dash or hyphen (-), NO double quotation marks ("), NO emojis, NO multiple dots (...), and NO meetup, "to be together", or number exchange.`,
      ];

      if (singleReply) {
        const moodLabel =
          subCategory === 'friendship'
            ? 'a man who looks for friendship'
            : subCategory === 'real_love'
            ? 'a man who is searching and wants to have real love'
            : 'a man who loves hot and seductive conversation';
        taskPrompt = [
          `Write ONE Mood Provo message tailored for ${moodLabel}, addressed to ${clientName}.`,
          ...categoryRules,
          `Output ONLY the single message text.`,
        ].join('\n');
      } else if (subCategory === 'all_categories') {
        taskPrompt = [
          `Generate FULL samples in ONE page ONLY for ALL THREE male chatter categories below — EXACTLY ${countPerCategory} unique messages for EACH category (45 messages total):`,
          `Category 1: MAN WHO LOVES HOT AND SEDUCTIVE CONVERSATION (${countPerCategory} messages)`,
          `Category 2: MAN WHO LOOKS FOR FRIENDSHIP (${countPerCategory} messages)`,
          `Category 3: MAN WHO IS SEARCHING AND WANTS TO HAVE REAL LOVE (${countPerCategory} messages)`,
          ...categoryRules,
          `Format cleanly in one page with these exact section headers:`,
          `[CATEGORY: MAN WHO LOVES HOT AND SEDUCTIVE CONVERSATION]`,
          `1. ${clientName}, ...`,
          `... up to 15.`,
          `[CATEGORY: MAN WHO LOOKS FOR FRIENDSHIP]`,
          `1. ${clientName}, ...`,
          `... up to 15.`,
          `[CATEGORY: MAN WHO IS SEARCHING AND WANTS TO HAVE REAL LOVE]`,
          `1. ${clientName}, ...`,
          `... up to 15.`,
        ].join('\n');
      } else {
        const moodLabel =
          subCategory === 'friendship'
            ? 'A MAN WHO LOOKS FOR FRIENDSHIP'
            : subCategory === 'real_love'
            ? 'A MAN WHO IS SEARCHING AND WANTS TO HAVE A REAL LOVE'
            : 'A MAN WHO LOVES HOT AND SEDUCTIVE CONVERSATION';
        taskPrompt = [
          `Generate ${countPerCategory} unique Mood Provo sample messages in ONE page for the category: ${moodLabel}, addressed to ${clientName}.`,
          ...categoryRules,
          `Output ONLY a clean numbered list 1 to ${countPerCategory}, one message per line.`,
        ].join('\n');
      }
    } else if (preset === 'gift_pitch') {
      const maxChars = Math.min(124, Math.max(95, charLimit ?? 124));
      const giftTopic = targetGift || 'cute teddy bear';
      const contextClue =
        extraNote ||
        (lastConversation
          ? 'Tie directly to the latest conversation topic or mood above'
          : 'e.g., relaxing late at night or right after chatting/liking pics');
      if (singleReply) {
        taskPrompt = [
          `Virtual Gift Pitching Prompt ("Parinig" Style):`,
          `Act as a playful, flirty, and warm female persona pitching a virtual gift (${giftTopic}) naturally in chat for ${clientName}. Write ONE subtle hint ("parinig") without directly asking, begging, or demanding ${clientName} to send anything.`,
          `1. Structure & Formula:`,
          `- Step 1 (Address): Start naturally with ${clientName}'s name or a mirrored pet name.`,
          `- Step 2 (Connect to Context): Tie the "${giftTopic}" naturally to the current mood, setting, or activity (${contextClue}).`,
          `- Step 3 (Subtle Hint): Express a sweet wish or thought about how nice it would be to have/receive that item right now (phrasing like "would honestly make my night", "would be so nice to have", or "kinda wish someone would send me...").`,
          `2. Tone & Constraints:`,
          `- Must be strictly under 125 characters (${maxChars} characters or fewer).`,
          `- Keep it teasing, conversational, and affectionate using natural abbreviations (u, r, ur, rn, tbh, hehe, lol) and ZERO emojis.`,
          `- STRICT COMPLIANCE: Do NOT use any emojis under any circumstances. NEVER say "buy me", NEVER command "send me", NEVER mention credits, money, shipping, or cost.`,
          `Output ONLY the single ready-to-send chat line (no quotes, no labels, no markdown).`,
        ].join('\n');
      } else {
        taskPrompt = [
          `Virtual Gift Pitching Prompt ("Parinig" Style):`,
          `Act as a playful, flirty, and warm female persona pitching a virtual gift (${giftTopic}) naturally in chat for ${clientName}. Generate 3 distinct, subtle hint ("parinig") messages without directly asking, begging, or demanding ${clientName} to send anything.`,
          `1. Structure & Formula for EVERY option:`,
          `- Step 1 (Address): Start naturally with ${clientName}'s name or a warm mirrored pet name.`,
          `- Step 2 (Connect to Context): Tie "${giftTopic}" naturally to the current mood/setting/activity (${contextClue}).`,
          `- Step 3 (Subtle Hint): Express a sweet wish/thought about how nice it would be to have/receive that item right now (e.g., "would honestly make my night", "would be so nice to have", "kinda wish someone would send me..."). Vary phrasing across all 3 options.`,
          `2. Tone & Constraints:`,
          `- Every option MUST be under 125 characters (${maxChars} characters or fewer).`,
          `- Keep it teasing, conversational, and affectionate using natural abbreviations (u, r, ur, rn, tbh, hehe, lol) and ZERO emojis.`,
          `- STRICT COMPLIANCE: Do NOT use any emojis under any circumstances. NEVER say "buy me", NEVER command "send me", NEVER mention credits, money, shipping, or cost.`,
          `Output ONLY a clean numbered list 1 to 3.`,
        ].join('\n');
      }
    } else {
      const maxChars = singleReply ? Math.min(124, charLimit ?? 124) : Math.min(220, charLimit ?? 124);
      if (singleReply) {
        taskPrompt = [
          `Output ONE personalized, ready-to-send English follow-up/provocation line for ${clientName} to re-engage a non-responsive user.`,
          `STRICT MANDATORY RULES:`,
          `1. Mirror any endearment from chat history or include ${clientName}'s name naturally (never repeat the same opening phrase or wording from Recent AI Replies).`,
          `2. CONTEXT-DRIVEN HOOKS: Use previous chat history or target profile details (age, bio, interests, or work) to craft a light, curious, or teasing follow-up WITHOUT sounding needy, pushy, or frustrated.`,
          `3. End with a light open-ended question or playful hook ending with a question mark (?).`,
          `4. STRICT LENGTH: Must be under 125 characters (${maxChars} characters or fewer).`,
          `5. SINGLE OUTPUT ONLY: Zero emojis, zero quotes, zero markdown, zero labels, zero hyphens/dashes, and zero multiple dots (...).`,
        ].join('\n');
      } else {
        taskPrompt = [
          `Generate 3 personalized, engaging English follow-up/provocation messages for ${clientName} tailored to previous chat history or their profile details (age, bio, interests, or work).`,
          `STRICT MANDATORY RULES:`,
          `1. Mirror any endearment or include ${clientName}'s name naturally in every option.`,
          `2. Give all 3 options COMPLETELY different opening structures & wording grounded in chat history or profile details (age, bio, interests, or work), inviting a reply playfully without sounding needy, pushy, or frustrated, and ending with a light open-ended question (?).`,
          `3. Keep every option strictly at ${maxChars} characters or fewer.`,
          `4. STRICTLY FORBIDDEN: NO emojis under any circumstances, NO dash or hyphen (-), NO double quotation marks ("), and NO multiple dots (...).`,
          `Output as a clean numbered list 1 to 3.`,
        ].join('\n');
      }
    }

    const variationAngle =
      CONVO_VARIATION_ANGLES[Math.floor(Math.random() * CONVO_VARIATION_ANGLES.length)];
    const disableHumanQuirks =
      preset === 'mail' ||
      preset === 'profile_opener' ||
      preset === 'chat_request' ||
      preset === 'mood_provo';
    const maxAllowedEmojis = 0;
    const isSingleOutputMode = (singleReply || preset === 'convo_reply') && preset !== 'mail';

    if (
      preset !== 'mail' &&
      preset !== 'profile_opener' &&
      preset !== 'chat_request' &&
      preset !== 'mood_provo'
    ) {
      taskPrompt += `\n\nMandatory Anti-Template, Endearment & Strict No-Emoji Rule:\n- Creative Angle for this turn: ${variationAngle}\n- Endearment & Name Mirroring: Check the conversation history for any endearment/pet name already used (e.g., darling, love, babe, sweetie) and mirror that exact endearment naturally, or weave ${clientName}'s first name in naturally (do not repeat the exact same opening pattern).\n- STRICT NO EMOJI: Zero emojis allowed.`;
    } else if (preset !== 'mail') {
      taskPrompt += `\n\nMandatory Anti-Template Angle:\n- Creative Angle for this turn: ${variationAngle}\n- Keep ZERO emojis and obey every punctuation/length rule strictly.`;
    }

    // Apply Asian / SEA casual abbreviations across casual/playful chat modes when enabled (skip in Professional/Formal modes)
    if (useAsianAbbr && preset !== 'mail' && preset !== 'chat_request' && !isFormalOrPro) {
      taskPrompt += `\n\nTexting Style (Casual Chat Abbreviations — Enabled): Naturally blend 1 to 3 casual chat abbreviations where they flow effortlessly—such as u, r, ur, rn, tbh, hehe, lol, ngl, haha, wbu, hbu, btw, idk, im, youre. (Still strictly obey ZERO emojis under any circumstances and exact character length rules!)`;
    }

    if (humanStyle && preset !== 'mail' && !disableHumanQuirks && !isFormalOrPro) {
      taskPrompt += `\n\nNatural Human Typos & Mobile Realism: Write like a real person texting live on a phone, NOT an AI copywriter. Start casually, avoid stiff AI phrasing, and at most 1 subtle mobile typo occasionally (e.g., "soo", "hehee", "reallyy", "thnk", "wht") keeping words completely readable and ZERO emojis. NEVER alter restricted/compliance words.${
        preset === 'wink_like'
          ? ' (IMPORTANT for Wink/Like: keep it SHORT under ' +
            Math.min(115, charLimit ?? 115) +
            ' chars, ZERO emojis, ZERO double quotes, ZERO hyphens, and ZERO multiple dots "..." while keeping that natural casual human tone & subtle typo!)'
          : ''
      }`;
    }

    const accountRecentReplies = getRecentAiReplies(accountKey);
    const avoidList = Array.from(new Set([...avoidPhrases, ...accountRecentReplies])).slice(0, 14);
    if (avoidList.length > 0 && preset !== 'mail') {
      taskPrompt += `\n\nSTRICT ANTI-REPEAT RULE (MANDATORY):\nCheck Recent AI Replies below. Never repeat the same opening phrase, structure, or wording (and avoid repetitive clichés like "fineee u win" or "wont back down"). Shift angle and phrasing naturally.`;
    }

    const resolvedSingleMax =
      preset === 'chat_request'
        ? Math.min(219, charLimit ?? 219)
        : preset === 'wink_like'
        ? Math.min(115, charLimit ?? 115)
        : Math.min(124, charLimit ?? 124);

    if (preset !== 'mail' && preset !== 'mood_provo') {
      const effectiveBudget = isSingleOutputMode
        ? preset === 'profile_opener'
          ? Math.min(180, charLimit ?? 180)
          : resolvedSingleMax
        : charLimit
        ? preset === 'profile_opener'
          ? Math.min(180, charLimit)
          : preset === 'chat_request'
          ? Math.min(219, charLimit)
          : preset === 'wink_like'
          ? Math.min(115, charLimit)
          : preset === 'follow_up'
          ? Math.min(220, charLimit)
          : preset === 'convo_reply' || preset === 'gift_pitch'
          ? Math.min(124, charLimit)
          : charLimit
        : null;
      if (effectiveBudget) {
        taskPrompt += `\n\nStrict Character Budget: Every single generated message MUST be <= ${effectiveBudget} characters long (excluding any leading "1. " prefix).`;
      }
    }

    const userContext = [
      personaSummary
        ? `Persona Profile (YOU — adapt strictly to this account's profile, personality, language, and Persona Profile Location):\n${personaSummary}`
        : '',
      profileMode !== 'auto' ? `Selected Chat Mode: ${profileMode}` : '',
      `Client Name: ${clientName}`,
      `Client Presence: ${clientStatus === 'online' ? 'Currently ONLINE' : 'Currently OFFLINE'}`,
      isNewLimit ? 'Task Status: NEW LIMITS (fresh message slot opened)' : '',
      preset === 'gift_pitch' ? `Target Virtual Gift: ${targetGift}` : '',
      profileSummary ? `Target User Profile Info:\n${profileSummary}` : 'Target User Profile Info: Minimal / online user',
      lastConversation ? `Conversation History (Analyze topic, language, tone, endearments & heat level):\n${lastConversation}` : 'Conversation History: None yet',
      avoidList.length > 0 && preset !== 'mail'
        ? `Recent AI Replies (Account ${accountKey} — NEVER repeat these opening phrases, structures, or wording):\n${avoidList
            .map((p) => `- ${p}`)
            .join('\n')}`
        : '',
      extraNote ? `Operator Note / Context Focus: ${extraNote}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const generateWithResilience = async (promptText: string) => {
      const systemInstruction = isSingleOutputMode
        ? AUTOPILOT_SINGLE_SYSTEM_INSTRUCTION
        : MASTER_MODERATION_SYSTEM_INSTRUCTION;

      const attempts: Array<{model: string; useThinkingLow: boolean; delayMs: number}> = [
        {model: 'gemini-4-hydrogen', useThinkingLow: true, delayMs: 0},
        {model: 'gemini-4-hydrogen', useThinkingLow: true, delayMs: 600},
        {model: 'gemini-3.5-flash-lite', useThinkingLow: false, delayMs: 300},
      ];

      let lastErr: unknown = null;
      for (const attempt of attempts) {
        if (attempt.delayMs > 0) {
          await new Promise((r) => setTimeout(r, attempt.delayMs));
        }
        try {
          const response = await geminiAi.models.generateContent({
            model: attempt.model,
            contents: promptText,
            config: {
              systemInstruction,
              ...(attempt.useThinkingLow
                ? {thinkingConfig: {thinkingLevel: ThinkingLevel.LOW}}
                : {}),
            },
          });
          const out = stripHtmlTags((response.text ?? '').trim());
          if (out) return out;
        } catch (err) {
          lastErr = err;
          const rawMsg = err instanceof Error ? err.message : String(err);
          const isTransient =
            rawMsg.includes('503') ||
            rawMsg.includes('UNAVAILABLE') ||
            rawMsg.includes('429') ||
            rawMsg.includes('RESOURCE_EXHAUSTED') ||
            rawMsg.includes('500') ||
            rawMsg.includes('fetch');
          if (!isTransient) {
            throw err;
          }
        }
      }
      throw lastErr ?? new Error('AI service is temporarily busy. Please try again.');
    };

    try {
      let text = await generateWithResilience(
        `${taskPrompt}\n\n${ANTI_MISLEAD_POLICY_BLOCK}\n\n---\n${userContext}`
      );
      const violations = findServerMisleadMatches(text, preset === 'mail');
      if (violations.length > 0) {
        text = await generateWithResilience(
          [
            `REWRITE REQUIRED — Your previous draft violated platform compliance rules by including: ${violations.join(', ')}.`,
            `Rewrite completely with ZERO promises/hints about off-platform meetups, traveling, flights, real-world shipping or home addresses, exchanging phone numbers/WhatsApp/Telegram/social media, sexually explicit terms or profanity, false photo/video sending promises, direct gift begging ("buy me", "send me", credits, money), or shift/logging-off references.`,
            `Keep all formatting, ZERO emojis, character count, and tone requirements identical:\n${taskPrompt}\n\nPrevious draft to fix:\n${text}`,
          ].join('\n\n')
        );
      }
      if (isSingleOutputMode && avoidList.length > 0) {
        if (isTooSimilarReply(text, avoidList, clientName)) {
          const altAngle =
            CONVO_VARIATION_ANGLES[
              (CONVO_VARIATION_ANGLES.indexOf(variationAngle) + 3) % CONVO_VARIATION_ANGLES.length
            ];
          const rewritten = await generateWithResilience(
            [
              `ANTI-REPEAT REWRITE REQUIRED: Your previous draft ("${text}") repeated an opening phrase, structure, or wording from Recent AI Replies.`,
              `Write ONE completely fresh, unique line with a totally different opening word, angle, and wording (${altAngle}).`,
              `${taskPrompt}\n\n${ANTI_MISLEAD_POLICY_BLOCK}\n\n---\n${userContext}`,
            ].join('\n\n')
          );
          if (rewritten && !findServerMisleadMatches(rewritten, preset === 'mail').length) {
            text = rewritten;
          }
        }
      }

      if (isSingleOutputMode) {
        // Guarantee strictly 1 clean ready-to-send line (no labels, quotes, markdown, numbering, emojis)
        text = text
          .split(/\r?\n/)
          .map((line) => line.replace(/^\d+[.)]\s+/, '').replace(/^(?:reply|message|line)\s*:\s*/i, '').trim())
          .find(Boolean) ?? text;
        text = text.replace(/[*_`~]/g, '').replace(/^['"]+|['"]+$/g, '').trim();
      }

      if (preset === 'profile_opener' || preset === 'wink_like' || preset === 'mood_provo') {
        text = sanitizeStrictFormat(text, {
          noQuotes: true,
          noHyphens: true,
          noEllipsis: true,
          maxEmojis: 0,
        });
      } else if (preset === 'chat_request') {
        text = sanitizeStrictFormat(text, {
          noQuotes: true,
          noHyphens: true,
          maxEmojis: 0,
        });
        const firstLower = (clientName.trim().split(/\s+/)[0] || 'there').toLowerCase();
        if (firstLower && firstLower !== 'there') {
          const escapedFirst = firstLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          text = text.replace(
            new RegExp(`(^|\\n)(\\d+[.)]\\s+)?(hey|hi)\\s+${escapedFirst}\\b`, 'gi'),
            (_m, lead, numPrefix, greetWord) =>
              `${lead}${numPrefix ?? ''}${String(greetWord).toLowerCase()} ${firstLower}`
          );
        }
      } else if (preset === 'follow_up' || isSingleOutputMode) {
        text = sanitizeStrictFormat(text, {
          noQuotes: true,
          noHyphens: preset === 'follow_up',
          noEllipsis: preset === 'follow_up',
          maxEmojis: 0,
        });
      } else if (preset !== 'mail') {
        text = sanitizeStrictFormat(text, {maxEmojis: maxAllowedEmojis});
      }

      if (isSingleOutputMode && preset !== 'profile_opener' && text.length > resolvedSingleMax) {
        const shortened = await generateWithResilience(
          [
            `SHORTEN STRICTLY TO UNDER ${resolvedSingleMax + 1} CHARACTERS (${resolvedSingleMax} chars max, currently ${text.length} chars): "${text}"`,
            preset === 'chat_request'
              ? `Keep "hey/hi <lowercase firstname>,", keep 2 to 3 ALL CAPS emphasis words, casual shorthand, 1 open-ended question, ZERO emojis, ZERO hyphens/dashes, and ZERO quotes.`
              : `Output ONLY the shortened 1-line chat message with a light open-ended hook, zero quotes, zero markdown, zero labels, and ZERO emojis.`,
          ].join('\n\n')
        );
        if (shortened && !findServerMisleadMatches(shortened, false).length) {
          const cleanShort = sanitizeStrictFormat(
            shortened.split(/\r?\n/).find(Boolean)?.replace(/[*_`~]/g, '').replace(/^['"]+|['"]+$/g, '').trim() || '',
            {noQuotes: true, noHyphens: preset === 'chat_request', maxEmojis: 0}
          );
          if (cleanShort && cleanShort.length <= resolvedSingleMax) {
            text = cleanShort;
          }
        }
        if (text.length > resolvedSingleMax) {
          const sliced = text.slice(0, resolvedSingleMax);
          const lastSpace = sliced.lastIndexOf(' ');
          text = (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim();
        }
      }

      if (preset !== 'mail') {
        recordRecentAiReplies(accountKey, text);
      }
      res.json({text});
    } catch (err) {
      let friendly = err instanceof Error ? err.message : 'AI generation failed.';
      try {
        const parsed = JSON.parse(friendly) as {error?: {message?: string}};
        if (parsed?.error?.message) friendly = parsed.error.message;
      } catch {
        // keep plain string
      }
      res.status(502).json({error: friendly});
    }
  });

  app.post('/api/ai/generate-mail', async (req: Request, res: Response) => {
    if (!geminiAi) {
      res.status(503).json({error: 'Gemini AI key is not configured on the server.'});
      return;
    }

    const body = req.body as {
      clientName?: unknown;
      tuName?: unknown;
      personaSummary?: unknown;
      profileSummary?: unknown;
      lastConversation?: unknown;
      mailConversation?: unknown;
      contextSource?: unknown;
      mailMode?: unknown;
      photoCount?: unknown;
      videoCount?: unknown;
      mediaTitles?: unknown;
      extraNote?: unknown;
      useAsianAbbr?: unknown;
    };

    const clientName =
      typeof body?.clientName === 'string' && body.clientName.trim()
        ? body.clientName.trim().slice(0, 80)
        : 'Sweetheart';
    const tuName =
      typeof body?.tuName === 'string' && body.tuName.trim()
        ? body.tuName.trim().slice(0, 80)
        : 'Me';
    const personaSummary =
      typeof body?.personaSummary === 'string' ? stripHtmlTags(body.personaSummary).slice(0, 1600) : '';
    const profileSummary =
      typeof body?.profileSummary === 'string' ? stripHtmlTags(body.profileSummary).slice(0, 2000) : '';
    const lastConversation =
      typeof body?.lastConversation === 'string'
        ? stripHtmlTags(body.lastConversation).slice(0, 4500)
        : '';
    const mailConversation =
      typeof body?.mailConversation === 'string'
        ? stripHtmlTags(body.mailConversation).slice(0, 4500)
        : '';
    const contextSource: 'both' | 'mail' | 'chat' =
      body?.contextSource === 'mail' || body?.contextSource === 'chat'
        ? body.contextSource
        : 'both';
    const mailMode: 'first' | 'followup' =
      body?.mailMode === 'followup' ? 'followup' : 'first';
    const rawPhotos = Number(body?.photoCount);
    const photoCount =
      mailMode === 'followup'
        ? Math.min(4, Math.max(1, Number.isFinite(rawPhotos) ? Math.round(rawPhotos) : 3))
        : 5;
    const rawVideos = Number(body?.videoCount);
    const videoCount =
      mailMode === 'followup'
        ? Math.min(1, Math.max(0, Number.isFinite(rawVideos) ? Math.round(rawVideos) : 0))
        : 1;
    const extraNote =
      typeof body?.extraNote === 'string' ? stripHtmlTags(body.extraNote).slice(0, 500) : '';
    const useAsianAbbr =
      body?.useAsianAbbr === undefined ? true : Boolean(body?.useAsianAbbr);
    const mediaTitles = Array.isArray(body?.mediaTitles)
      ? body.mediaTitles
          .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
          .slice(0, 20)
      : [];

    const stripHtmlAndEmojis = (str: string) =>
      stripHtmlTags(str)
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();

    const clampMaxSevenSentences = (text: string) => {
      const normalized = stripHtmlTags(text).replace(/\s*\n+\s*/g, ' ').trim();
      const parts = normalized.match(/[^.!?]+[.!?]+(?:\s|$)/g);
      if (!parts) return normalized;
      return parts
        .slice(0, 7)
        .map((s) => s.trim())
        .join(' ')
        .trim();
    };

    const mediaPhrase =
      videoCount > 0
        ? `${photoCount} attached photo${photoCount === 1 ? '' : 's'} and 1 attached video`
        : `${photoCount} attached photo${photoCount === 1 ? '' : 's'}`;

    const modeGuidance =
      mailMode === 'followup'
        ? `MAIL MODE = FOLLOW-UP MAIL (Existing mail history with ${clientName}): Continue naturally from the previous mail letters and/or latest chat conversation as a sweet romantic follow-up. Keep the attached ${mediaPhrase} central to the excitement.`
        : `MAIL MODE = FIRST HIGH-QUALITY MAIL: Build an unforgettable first letter based on the latest chat conversation and ${clientName}'s preferences, teasing the ${mediaPhrase}.`;

    const contextSections: string[] = [];
    if ((contextSource === 'both' || contextSource === 'mail') && mailConversation) {
      contextSections.push(`Existing Mail Conversation History (Prior Letters):\n${mailConversation}`);
    }
    if ((contextSource === 'both' || contextSource === 'chat') && lastConversation) {
      contextSections.push(`Latest Chat Conversation History:\n${lastConversation}`);
    }
    if (contextSections.length === 0) {
      contextSections.push(
        mailConversation
          ? `Existing Mail Conversation History:\n${mailConversation}`
          : lastConversation
          ? `Latest Chat Conversation History:\n${lastConversation}`
          : 'Conversation History: None yet (lean warmly on profile interests)'
      );
    }

    const prompt = [
      `Create a HIGH-QUALITY ${mailMode === 'followup' ? 'Follow-Up ' : ''}Mail for ${clientName} (from ${tuName}) grounded directly in the conversation history and profile preferences below.`,
      modeGuidance,
      `MANDATORY CHECKLIST:`,
      `- PLAIN TEXT ONLY: NEVER output HTML tags such as <p>, </p>, <br>, or <div> anywhere in body, subject, or chatNotice! Just plain sentences separated by spaces.`,
      `- Main idea/topic: Focus clearly on ONE specific, engaging main topic directly referencing details from the ${
        contextSource === 'mail'
          ? 'existing mail conversation'
          : contextSource === 'chat'
          ? 'latest chat conversation'
          : 'existing mail & latest chat conversation'
      } or ${clientName}'s interests (never write generic filler like "surrounded by the arts and simple beauties").`,
      `- Endearment & Name Mirroring: Check existing Mail & Chat history for any endearment or pet name already in use (such as darling, love, babe, sweetie) or ${clientName}'s first name, and mirror that exact endearment naturally so the tone stays personal and consistent.`,
      `- LIMIT the email body strictly to AT MOST 7 provocative, sweet, romantic sentences total (5 to 7 crisp sentences).`,
      `- First sentence MUST be catchy, attention-grabbing, flirty, SWEET, and ROMANTIC.`,
      `- Include EXACTLY 2 provocative open-ended questions inside those sentences.`,
      `- Provoke ${clientName} to open and view the ${mediaPhrase} that complement the mail topic and ${clientName}'s preferences.`,
      useAsianAbbr
        ? `- TONE & ASIAN ABBREVIATIONS: Write warmly like a real human persona and blend 2 to 4 casual Asian/SEA text abbreviations naturally (such as u, ur, rn, tbh, ngl, hehe, haha, btw, tc, pics, msg, im, youre) while keeping the letter sweet, romantic, and easy to read.`
        : `- TONE: Warm, human, romantic, and unscripted.`,
      `- If the prior conversation has explicit/NSFW parts, transform them gracefully into emotional tension, closeness, atmosphere, and sweet romantic imagination (avoid sexually explicit terms, graphic anatomical descriptions, or profanity).`,
      `- STRICT ANTI-MISLEAD (MEETUP, TRAVEL & SHIPPING): NEVER mislead or give false hopes about off-platform meetups, traveling, visiting, flying, offline dates, or real-world shipping/addresses—even if the client asked.`,
      `- STRICT ANTI-MISLEAD (EXCHANGE NUMBER / CONTACT): NEVER promise, offer, request, or hint at exchanging phone numbers, WhatsApp, Telegram, Viber, social media, or taking communication off this site.`,
      `- STRICT COMPLIANCE: Never mention shifts/logging off, money transfers, or direct begging for gifts/credits.`,
      `- Tell ${clientName} you are looking forward to his reply and ask him to reply to this email in a romantic and sweet way.`,
      `- STRICTLY NO EMOJIS anywhere in subject, body, or chatNotice under any circumstances.`,
      '',
      `Return ONLY valid JSON with these keys:`,
      `{`,
      `  "subject": "Short catchy romantic subject line (plain text, no emoji)",`,
      `  "topic": "2-5 word main topic",`,
      `  "body": "The complete email body (plain text, NO <p> tags, 5-7 sentences max, 2 questions, no emoji)",`,
      `  "chatNotice": "Short 1-sentence chat notification telling ${clientName} a special letter with ${mediaPhrase} was just sent to his inbox (plain text, no emoji, no double quotes, no hyphen)"`,
      `}`,
      '',
      `Client Name: ${clientName}`,
      personaSummary ? `Your Persona Profile (YOU — stay consistent with location, age, interests & background):\n${personaSummary}` : '',
      profileSummary ? `Client Profile & Preferences:\n${profileSummary}` : '',
      ...contextSections,
      mediaTitles.length > 0
        ? `Attached Vault Media Titles to Reference Naturally (${mediaPhrase}): ${mediaTitles.join(', ')}`
        : '',
      extraNote ? `Extra Focus: ${extraNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const attempts = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
    for (const model of attempts) {
      try {
        const response = await geminiAi.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            ...(model === 'gemini-4-hydrogen'
              ? {thinkingConfig: {thinkingLevel: ThinkingLevel.LOW}}
              : {}),
          },
        });
        const rawText = (response.text ?? '').trim();
        if (!rawText) continue;
        const parsed = JSON.parse(rawText) as {
          subject?: string;
          topic?: string;
          body?: string;
          chatNotice?: string;
        };
        let cleanBody = clampMaxSevenSentences(stripHtmlAndEmojis(parsed.body ?? ''));
        if (!cleanBody) continue;
        let cleanSubject = stripHtmlAndEmojis(parsed.subject ?? `Thinking of you, ${clientName}`);
        const cleanTopic = stripHtmlAndEmojis(parsed.topic ?? 'Sweet thoughts');
        let cleanNotice = sanitizeStrictFormat(
          stripHtmlAndEmojis(
            parsed.chatNotice ??
              `${clientName}, I just sent u a special letter with ${mediaPhrase} waiting in ur inbox.`
          ),
          {noQuotes: true, noHyphens: true, noEllipsis: true, maxEmojis: 0}
        );

        const mailViolations = findServerMisleadMatches(
          `${cleanSubject}\n${cleanBody}\n${cleanNotice}`,
          true
        );
        if (mailViolations.length > 0) {
          const rewriteResp = await geminiAi.models.generateContent({
            model,
            contents: [
              `REWRITE THIS MAIL JSON IMMEDIATELY. It violated compliance rules by mentioning: ${mailViolations.join(', ')}.`,
              `Remove ANY promise, hint, or offer to meet up in person, travel, visit, exchange phone numbers, WhatsApp, Telegram, social media, off-platform contacts, direct gift/money asks, or shifts/logging off.`,
              `Keep all rules: PLAIN TEXT ONLY (NO <p> or HTML tags), sweet & romantic${useAsianAbbr ? ' with light natural abbreviations (u, ur, rn, tbh)' : ''}, catchy first sentence, max 7 sentences, 2 provocative questions, reference ${mediaPhrase}, ask for reply on this email, NO EMOJIS.`,
              `Return ONLY valid JSON {"subject","topic","body","chatNotice"}:`,
              JSON.stringify({
                subject: cleanSubject,
                topic: cleanTopic,
                body: cleanBody,
                chatNotice: cleanNotice,
              }),
            ].join('\n\n'),
            config: {
              responseMimeType: 'application/json',
              ...(model === 'gemini-4-hydrogen'
                ? {thinkingConfig: {thinkingLevel: ThinkingLevel.LOW}}
                : {}),
            },
          });
          const rewrittenRaw = (rewriteResp.text ?? '').trim();
          if (rewrittenRaw) {
            const rewritten = JSON.parse(rewrittenRaw) as {
              subject?: string;
              body?: string;
              chatNotice?: string;
            };
            const nextBody = clampMaxSevenSentences(stripHtmlAndEmojis(rewritten.body ?? ''));
            if (nextBody) cleanBody = nextBody;
            if (rewritten.subject) cleanSubject = stripHtmlAndEmojis(rewritten.subject);
            if (rewritten.chatNotice) {
              cleanNotice = sanitizeStrictFormat(stripHtmlAndEmojis(rewritten.chatNotice), {
                noQuotes: true,
                noHyphens: true,
                noEllipsis: true,
                maxEmojis: 0,
              });
            }
          }
        }

        const sentences = cleanBody.match(/[^.!?]+[.!?]+/g) ?? [cleanBody];
        res.json({
          subject: cleanSubject,
          topic: cleanTopic,
          body: cleanBody,
          chatNotice: cleanNotice,
          sentenceCount: sentences.length,
        });
        return;
      } catch {
        // try fallback model
      }
    }

    res.status(502).json({error: 'Unable to generate high-quality mail right now.'});
  });

  app.post('/api/ai/summarize-report', async (req: Request, res: Response) => {
    if (!geminiAi) {
      res.status(503).json({error: 'Gemini AI key is not configured on the server.'});
      return;
    }

    const body = req.body as {
      items?: Array<{
        id?: unknown;
        clientName?: unknown;
        category?: unknown;
        tuName?: unknown;
        messagesText?: unknown;
      }>;
    };

    const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 30) : [];
    const cleanedItems = rawItems
      .map((item) => ({
        id: typeof item?.id === 'string' ? item.id.trim().slice(0, 80) : '',
        clientName: typeof item?.clientName === 'string' ? item.clientName.trim().slice(0, 80) : 'Client',
        category: item?.category === 'NEW' ? 'NEW' : 'OLD',
        tuName: typeof item?.tuName === 'string' ? item.tuName.trim().slice(0, 80) : 'TU',
        messagesText:
          typeof item?.messagesText === 'string' ? item.messagesText.trim().slice(0, 1800) : '',
      }))
      .filter((item) => item.id && item.messagesText);

    if (cleanedItems.length === 0) {
      res.json({summaries: {}});
      return;
    }

    const prompt = [
      'Summarize each client chat history below in 1 to 2 clear, concise sentences (Taglish or natural English) focusing on:',
      '- What the client and operator talked about (main topic, mood/interests)',
      '- What follow-up or reply was sent.',
      'Return ONLY a valid JSON object mapping each "id" to its summary string. No markdown code fences.',
      '',
      JSON.stringify(cleanedItems),
    ].join('\n');

    const attempts = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
    for (const model of attempts) {
      try {
        const response = await geminiAi.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            ...(model === 'gemini-4-hydrogen'
              ? {thinkingConfig: {thinkingLevel: ThinkingLevel.LOW}}
              : {}),
          },
        });
        const rawText = (response.text ?? '').trim();
        if (rawText) {
          const parsed = JSON.parse(rawText) as Record<string, string>;
          res.json({summaries: parsed});
          return;
        }
      } catch {
        // try fallback model
      }
    }

    res.status(502).json({error: 'Unable to generate AI summaries right now.'});
  });

  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const devDistDir = path.resolve(__dirname, 'dev-dist');
    app.get(/^\/(workbox-[^/]+\.js|suppress-warnings\.js)$/, (req, res, next) => {
      const fileName = path.basename(req.path);
      const target = path.join(devDistDir, fileName);
      if (fs.existsSync(target)) {
        res.type('application/javascript; charset=utf-8');
        res.sendFile(target);
        return;
      }
      next();
    });

    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : {server: httpServer},
        ws: {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Helper App Mobile server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
