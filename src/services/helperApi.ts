import {
  AiPresetType,
  AssignedProfile,
  ChatFilter,
  ChatMessage,
  Conversation,
  MediaAsset,
  ProfileMode,
  RuProfileDetails,
  SearchProfileCandidate,
  ShiftItem,
} from '../types';

export interface HelperLoginResult {
  sessionToken: string;
  email: string;
  authData: Record<string, unknown>;
}

async function postJson<T>(
  url: string,
  body: unknown,
  sessionToken?: string | null
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(sessionToken ? {Authorization: `Bearer ${sessionToken}`} : {}),
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`
    );
  }
  return data as T;
}

export async function loginToHelperApp(
  email: string,
  password: string
): Promise<HelperLoginResult> {
  return postJson<HelperLoginResult>('/api/helper/login', {email, password});
}

export async function logoutFromHelperApp(sessionToken: string): Promise<void> {
  await postJson('/api/helper/logout', {}, sessionToken).catch(() => undefined);
}

export async function rpcCallOne<T = Record<string, unknown>>(
  sessionToken: string,
  operation: string,
  item: Record<string, unknown> = {}
): Promise<T> {
  const resp = await postJson<{
    results?: Array<{data?: T; error?: {message?: string}} & T>;
    errors?: Array<{message?: string}>;
  }>('/api/helper/rpc', {operation, item}, sessionToken);

  if (resp.errors?.[0]?.message) {
    throw new Error(resp.errors[0].message);
  }
  if (!resp.results) {
    return resp as unknown as T;
  }
  const first = resp.results[0];
  if (!first) return {} as T;
  if (first.error?.message) {
    throw new Error(first.error.message);
  }
  return (first.data ?? first) as T;
}

export async function rpcCallBatch<T = Record<string, unknown>>(
  sessionToken: string,
  operation: string,
  items: Array<Record<string, unknown>>
): Promise<T[]> {
  if (items.length === 0) return [];
  const resp = await postJson<{
    results?: Array<{data?: T} & T>;
  }>('/api/helper/rpc', {operation, items}, sessionToken);

  return (resp.results ?? []).map((r) => {
    if (r && typeof r === 'object' && r.data && typeof r.data === 'object') {
      return {...r, ...(r.data as Record<string, unknown>)} as T;
    }
    return ((r?.data ?? r) as T);
  });
}

function flattenTuPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {...raw};
  for (const key of [
    'tu',
    'profile',
    'details',
    'info',
    'data',
    'personal',
    'location',
    'preferences',
    'about',
  ]) {
    const val = raw[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      Object.assign(merged, val as Record<string, unknown>);
    }
  }
  // Keep top-level scalar overrides (e.g., id, name) if present
  for (const [k, v] of Object.entries(raw)) {
    if (v !== null && v !== undefined && typeof v !== 'object') {
      merged[k] = v;
    }
  }
  return merged;
}

function readTuStr(merged: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const val = merged[k];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nestedObj = val as Record<string, unknown>;
      const nested = nestedObj.name ?? nestedObj.title ?? nestedObj.label ?? nestedObj.value;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
  }
  return undefined;
}

function readTuList(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const list = raw
      .map((item) =>
        typeof item === 'string'
          ? item.trim()
          : item && typeof item === 'object'
          ? String(
              (item as Record<string, unknown>).name ??
                (item as Record<string, unknown>).title ??
                (item as Record<string, unknown>).label ??
                ''
            ).trim()
          : ''
      )
      .filter(Boolean);
    return list.length > 0 ? list : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const list = raw
      .split(/[,;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? list : undefined;
  }
  return undefined;
}

function computeAgeFromBirthDate(birthDate?: string): number | undefined {
  if (!birthDate) return undefined;
  const parsed = Date.parse(birthDate);
  if (Number.isNaN(parsed)) return undefined;
  const age = Math.floor((Date.now() - parsed) / (365.2425 * 24 * 60 * 60 * 1000));
  return age >= 18 && age <= 99 ? age : undefined;
}

function extractTuProfilePatch(raw: Record<string, unknown>): Partial<AssignedProfile> {
  const merged = flattenTuPayload(raw);
  const rawAge = Number(merged.age ?? merged.years);
  const birthDate = readTuStr(merged, 'birthDate', 'birthday', 'dob');
  const age =
    Number.isFinite(rawAge) && rawAge >= 18 && rawAge <= 99
      ? Math.round(rawAge)
      : computeAgeFromBirthDate(birthDate);

  const name = readTuStr(merged, 'name', 'firstName', 'displayName', 'nickname', 'username');
  const avatar = readTuStr(merged, 'avatarUrl', 'avatar', 'photo', 'photoUrl', 'mainPhoto');
  const gender = readTuStr(merged, 'gender', 'sex');
  const country = readTuStr(merged, 'country', 'countryName', 'nation');
  const city = readTuStr(merged, 'city', 'cityName', 'town', 'location');
  const aboutRaw = readTuStr(
    merged,
    'about',
    'bio',
    'description',
    'selfDescription',
    'aboutMe',
    'story'
  );
  const about = aboutRaw ? stripHtmlTags(aboutRaw) : undefined;
  const occupation = readTuStr(merged, 'occupation', 'job', 'work', 'profession');
  const hobbies = readTuList(merged.hobbies ?? merged.interests ?? merged.likes);
  const languages = readTuList(merged.languages ?? merged.spokenLanguages);
  const maritalStatus = readTuStr(merged, 'maritalStatus', 'relationshipStatus', 'status');
  const goals = readTuList(merged.goals ?? merged.purpose ?? merged.lookingForGoals);
  const lookingFor = readTuStr(merged, 'lookingFor', 'lookingForText', 'preferencesText');
  const personality = readTuStr(merged, 'personality', 'traits', 'vibe', 'character');
  const communicationStyle = readTuStr(merged, 'communicationStyle', 'style', 'tone');
  const preferredLanguage = readTuStr(merged, 'preferredLanguage', 'language', 'lang');
  const relationshipContext = readTuStr(merged, 'relationshipContext', 'relationship');

  return {
    ...(name ? {name} : {}),
    ...(avatar ? {avatar} : {}),
    ...(age ? {age} : {}),
    ...(gender ? {gender} : {}),
    ...(country ? {country} : {}),
    ...(city ? {city} : {}),
    ...(about ? {about} : {}),
    ...(occupation ? {occupation} : {}),
    ...(hobbies ? {hobbies} : {}),
    ...(languages ? {languages} : {}),
    ...(maritalStatus ? {maritalStatus} : {}),
    ...(goals ? {goals} : {}),
    ...(lookingFor ? {lookingFor} : {}),
    ...(personality ? {personality} : {}),
    ...(communicationStyle ? {communicationStyle} : {}),
    ...(preferredLanguage ? {preferredLanguage} : {}),
    ...(relationshipContext ? {relationshipContext} : {}),
  };
}

export function normalizeProfiles(authData: Record<string, unknown>): AssignedProfile[] {
  const rawTus = Array.isArray(authData.tus)
    ? (authData.tus as Array<Record<string, unknown>>)
    : Array.isArray(authData.profiles)
    ? (authData.profiles as Array<Record<string, unknown>>)
    : Array.isArray(authData.accounts)
    ? (authData.accounts as Array<Record<string, unknown>>)
    : authData.tu && typeof authData.tu === 'object'
    ? [authData.tu as Record<string, unknown>]
    : [];

  return rawTus.map((tu, idx) => {
    const idNum = tu.tuId ?? tu.idProfile ?? tu.profileId ?? tu.id ?? idx;
    const id = String(idNum);
    const patch = extractTuProfilePatch(tu);

    return {
      id,
      name: patch.name || `Profile #${id}`,
      handle: `@tu_${id}`,
      avatar: patch.avatar || '',
      unreadCount: Number(tu.unreadCount ?? 0) || 0,
      activeChats: Number(tu.activeChats ?? 0) || 0,
      age: patch.age,
      gender: patch.gender,
      country: patch.country,
      city: patch.city,
      about: patch.about,
      occupation: patch.occupation,
      hobbies: patch.hobbies,
      languages: patch.languages,
      maritalStatus: patch.maritalStatus,
      goals: patch.goals,
      lookingFor: patch.lookingFor,
      personality: patch.personality,
      communicationStyle: patch.communicationStyle,
      preferredLanguage: patch.preferredLanguage || 'auto',
      relationshipContext: patch.relationshipContext,
      siteSynced: Boolean(patch.about || patch.city || patch.country || patch.hobbies?.length),
    };
  });
}

export function formatPersonaSummary(
  profile?: AssignedProfile | null,
  activeChatMode?: string
): string {
  if (!profile) return '';
  const parts: string[] = [`Account ID: ${profile.id}`, `Persona Name: ${profile.name}`];
  if (profile.age) parts.push(`Persona Age: ${profile.age}`);
  if (profile.gender) parts.push(`Persona Gender: ${profile.gender}`);
  const loc = [profile.city, profile.country].filter(Boolean).join(', ');
  if (loc) {
    parts.push(`Persona Profile Location: ${loc}`);
  }
  if (profile.maritalStatus) parts.push(`Persona Marital Status: ${profile.maritalStatus}`);
  if (profile.languages?.length) parts.push(`Persona Languages: ${profile.languages.join(', ')}`);
  if (profile.personality) parts.push(`Persona Personality: ${profile.personality}`);
  if (profile.communicationStyle) {
    parts.push(`Communication Style: ${profile.communicationStyle}`);
  }
  if (profile.preferredLanguage && profile.preferredLanguage !== 'auto') {
    parts.push(`Preferred Language: ${profile.preferredLanguage}`);
  } else {
    parts.push(`Preferred Language: Auto (match the sender's language naturally)`);
  }
  if (activeChatMode && activeChatMode !== 'auto') {
    parts.push(`Selected Chat Mode: ${activeChatMode}`);
  }
  if (profile.occupation) parts.push(`Persona Work: ${profile.occupation}`);
  if (profile.hobbies?.length) parts.push(`Persona Interests: ${profile.hobbies.join(', ')}`);
  if (profile.goals?.length) parts.push(`Persona Goals: ${profile.goals.join(', ')}`);
  if (profile.lookingFor) parts.push(`Persona Looking For: ${profile.lookingFor}`);
  if (profile.about) parts.push(`Persona Background / Bio: ${profile.about}`);
  if (profile.relationshipContext) {
    parts.push(`Relationship Context: ${profile.relationshipContext}`);
  }
  return parts.join('\n');
}

function mergeProfileWithPatch(
  base: AssignedProfile,
  patch: Partial<AssignedProfile>,
  syncedAt?: string
): AssignedProfile {
  return {
    ...base,
    name: patch.name || base.name,
    avatar: patch.avatar || base.avatar,
    age: patch.age ?? base.age,
    gender: patch.gender || base.gender,
    country: patch.country || base.country,
    city: patch.city || base.city,
    about: patch.about || base.about,
    occupation: patch.occupation || base.occupation,
    hobbies: patch.hobbies?.length ? patch.hobbies : base.hobbies,
    languages: patch.languages?.length ? patch.languages : base.languages,
    maritalStatus: patch.maritalStatus || base.maritalStatus,
    goals: patch.goals?.length ? patch.goals : base.goals,
    lookingFor: patch.lookingFor || base.lookingFor,
    personality: patch.personality || base.personality,
    communicationStyle: patch.communicationStyle || base.communicationStyle,
    preferredLanguage: patch.preferredLanguage || base.preferredLanguage,
    relationshipContext: patch.relationshipContext || base.relationshipContext,
    siteSynced: true,
    lastSyncedAt: syncedAt || base.lastSyncedAt,
  };
}

export async function hydrateTuProfilesFromSite(
  sessionToken: string,
  profiles: AssignedProfile[]
): Promise<AssignedProfile[]> {
  if (!sessionToken || profiles.length === 0) return profiles;

  const syncedAt = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const numericTuIds = profiles.map((p) => toNumericOrString(p.id));
  const detailMap = new Map<string, Record<string, unknown>>();

  const absorbRecords = (records: Array<Record<string, unknown>>) => {
    for (const rec of records) {
      if (!rec || typeof rec !== 'object') continue;
      const flat = flattenTuPayload(rec);
      const rawId = flat.tuId ?? flat.idProfile ?? flat.profileId ?? flat.id;
      if (rawId != null) {
        const key = String(rawId);
        detailMap.set(key, {...(detailMap.get(key) ?? {}), ...rec});
      }
    }
  };

  // 1. Batch TU profile list endpoints
  const batchCalls: Array<{op: string; payload: Record<string, unknown>}> = [
    {op: 'v1/tu/profiles', payload: {tuIds: numericTuIds}},
    {op: 'v1/tu/list', payload: {tuIds: numericTuIds}},
    {op: 'v1/tu/list', payload: {}},
    {op: 'v1/auth/me', payload: {}},
    {op: 'v1/auth/profile', payload: {}},
  ];

  await Promise.all(
    batchCalls.map(async (c) => {
      try {
        const resp = await rpcCallOne<Record<string, unknown>>(sessionToken, c.op, c.payload);
        const extracted = extractListItems(resp, [
          'tus',
          'profiles',
          'items',
          'list',
          'accounts',
          'data',
        ]);
        if (extracted.items.length > 0) {
          absorbRecords(extracted.items);
        } else if (resp && typeof resp === 'object') {
          absorbRecords([resp]);
        }
      } catch {
        // try next endpoint
      }
    })
  );

  // 2. Also probe rpcCallBatch on v1/tu/profiles for per-ID batches
  try {
    const batchProfiles = await rpcCallBatch<Record<string, unknown>>(
      sessionToken,
      'v1/tu/profiles',
      numericTuIds.map((tuId) => ({tuId}))
    );
    absorbRecords(batchProfiles);
  } catch {
    // non-fatal
  }

  // 3. Per-TU individual detail lookups for any TU still missing bio/location/hobbies/age
  const perTuOps = [
    'v1/tu/details',
    'v1/tu/profile',
    'v1/tu/get',
    'v1/tu/info',
    'v1/profile/get',
    'v1/profile/details',
  ];

  await Promise.all(
    profiles.map(async (prof) => {
      const existingRec = detailMap.get(prof.id);
      const existingPatch = existingRec ? extractTuProfilePatch(existingRec) : {};
      if (
        (existingPatch.about || prof.about) &&
        (existingPatch.city || prof.city) &&
        (existingPatch.hobbies?.length || prof.hobbies?.length)
      ) {
        return;
      }

      const numTu = toNumericOrString(prof.id);
      for (const op of perTuOps) {
        let matched = false;
        for (const payload of [{tuId: numTu}, {id: numTu}]) {
          try {
            const resp = await rpcCallOne<Record<string, unknown>>(sessionToken, op, payload);
            if (resp && typeof resp === 'object' && Object.keys(resp).length > 0) {
              const flat = flattenTuPayload(resp);
              const patch = extractTuProfilePatch(resp);
              if (patch.about || patch.city || patch.country || patch.hobbies?.length || patch.age || patch.occupation) {
                detailMap.set(prof.id, {...(detailMap.get(prof.id) ?? {}), ...flat, ...resp});
                matched = true;
                break;
              }
            }
          } catch {
            // probe next payload / endpoint
          }
        }
        if (matched) break;
      }
    })
  );

  // 4. Opportunistically check embedded entry.tu metadata from communication/list if any TU still lacks city/about
  const stillMissing = profiles.filter((prof) => {
    const patch = detailMap.has(prof.id) ? extractTuProfilePatch(detailMap.get(prof.id)!) : {};
    return !patch.about && !prof.about && !patch.city && !prof.city;
  });
  if (stillMissing.length > 0) {
    try {
      const commPage = await queryCommunicationList(sessionToken, {
        tuIds: stillMissing.map((p) => toNumericOrString(p.id)),
        limit: 20,
      });
      for (const item of commPage.items) {
        if (item.tu && typeof item.tu === 'object') {
          absorbRecords([item.tu as Record<string, unknown>]);
        }
      }
    } catch {
      // non-fatal
    }
  }

  return profiles.map((prof) => {
    const raw = detailMap.get(prof.id);
    if (!raw) {
      return {...prof, lastSyncedAt: prof.lastSyncedAt ?? syncedAt};
    }
    const patch = extractTuProfilePatch(raw);
    return mergeProfileWithPatch(prof, patch, syncedAt);
  });
}

export async function syncLiveProfiles(
  sessionToken: string,
  currentProfiles: AssignedProfile[]
): Promise<AssignedProfile[]> {
  try {
    const heldTuIds = currentProfiles
      .map((p) => (Number.isNaN(Number(p.id)) ? p.id : Number(p.id)))
      .filter((id) => id !== '');
    const resp = await rpcCallOne<{
      added?: Array<Record<string, unknown>>;
      removed?: Array<string | number>;
      tus?: Array<Record<string, unknown>>;
      profiles?: Array<Record<string, unknown>>;
    }>(sessionToken, 'v1/auth/sync-tus', {heldTuIds});

    const removedSet = new Set((resp.removed ?? []).map((id) => String(id)));
    const kept = currentProfiles.filter((p) => !removedSet.has(p.id));
    const existingIds = new Set(kept.map((p) => p.id));
    const incomingRaw = resp.added ?? resp.tus ?? resp.profiles ?? [];
    const normalizedIncoming = normalizeProfiles({tus: incomingRaw});
    const added = normalizedIncoming.filter((p) => !existingIds.has(p.id));
    const combined = [...kept, ...added].map((p) => {
      const match = normalizedIncoming.find((inc) => inc.id === p.id);
      return match ? mergeProfileWithPatch(p, match) : p;
    });

    return await hydrateTuProfilesFromSite(sessionToken, combined);
  } catch {
    return await hydrateTuProfilesFromSite(sessionToken, currentProfiles).catch(
      () => currentProfiles
    );
  }
}

function toTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Handle Unix epoch in seconds (10 digits) vs milliseconds (13 digits)
    return value < 1e12 ? Math.round(value * 1000) : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    if (/^\d{9,13}(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
      }
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) return parsed;
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(trimmed)) {
      const isoParsed = Date.parse(trimmed.replace(' ', 'T'));
      if (!Number.isNaN(isoParsed)) return isoParsed;
    }
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getTime();
  }
  return 0;
}

function formatShortTime(value: unknown): string {
  if (!value) return 'Now';
  const ms = toTimestampMs(value);
  if (ms > 0) {
    const date = new Date(ms);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false});
    }
  }
  return typeof value === 'string' && value.trim() ? value.trim() : 'Now';
}

function toNumericOrString(id: string): number | string {
  return /^\d+$/.test(id) ? Number(id) : id;
}

function stripHtmlTags(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTimerDurationSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw > 86_400 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return num > 86_400 ? Math.floor(num / 1000) : num;
  }
  const hhmmss = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (hhmmss) {
    return Number(hhmmss[1]) * 3600 + Number(hhmmss[2]) * 60 + Number(hhmmss[3]);
  }
  const mmss = /^(\d{1,3}):(\d{2})$/.exec(trimmed);
  if (mmss) {
    return Number(mmss[1]) * 60 + Number(mmss[2]);
  }
  return 0;
}

function extractTaskIncomingTimeRaw(task: Record<string, unknown>): unknown {
  const msgObj =
    (task.message as Record<string, unknown> | undefined) ??
    (task.lastMessage as Record<string, unknown> | undefined) ??
    (task.letter as Record<string, unknown> | undefined) ??
    (task.data as Record<string, unknown> | undefined);
  const timerObj =
    task.timer && typeof task.timer === 'object' && !Array.isArray(task.timer)
      ? (task.timer as Record<string, unknown>)
      : undefined;

  return (
    task.taskAt ??
    task.incomingAt ??
    task.receivedAt ??
    task.createdAt ??
    task.startedAt ??
    task.assignedAt ??
    task.addedAt ??
    task.dateCreated ??
    task.timestamp ??
    task.updatedAt ??
    task.date ??
    msgObj?.createdAt ??
    msgObj?.timestamp ??
    timerObj?.startedAt ??
    timerObj?.createdAt
  );
}

function computeTaskExpiresAt(task: Record<string, unknown>): number | undefined {
  const timerObj =
    task.timer && typeof task.timer === 'object' && !Array.isArray(task.timer)
      ? (task.timer as Record<string, unknown>)
      : undefined;

  const expMs = toTimestampMs(
    task.expiresAt ??
      task.expiredAt ??
      task.expireAt ??
      task.deadlineAt ??
      task.deadline ??
      task.endAt ??
      task.endsAt ??
      task.dueAt ??
      task.timeoutAt ??
      task.validUntil ??
      timerObj?.expiresAt ??
      timerObj?.deadlineAt ??
      timerObj?.expireAt
  );
  if (expMs > 0) return expMs;

  const remMs = Number(task.remainingMs ?? timerObj?.remainingMs ?? 0);
  if (Number.isFinite(remMs) && remMs > 0) {
    return Date.now() + remMs;
  }

  const remSec = parseTimerDurationSeconds(
    task.remainingSeconds ??
      task.remainingTimeSeconds ??
      task.secondsLeft ??
      task.timeLeft ??
      task.ttlSeconds ??
      task.ttl ??
      task.remaining ??
      task.remainingTime ??
      task.countdown ??
      (typeof task.timer === 'string' || typeof task.timer === 'number' ? task.timer : undefined) ??
      timerObj?.remainingSeconds ??
      timerObj?.secondsLeft ??
      timerObj?.remainingTime
  );
  if (remSec > 0) {
    return Date.now() + remSec * 1000;
  }

  const durationSec = parseTimerDurationSeconds(
    task.timeoutSeconds ?? task.maxDurationSeconds ?? task.durationSeconds ?? timerObj?.durationSeconds
  );
  const createdMs = toTimestampMs(extractTaskIncomingTimeRaw(task));
  if (durationSec > 0 && createdMs > 0) {
    return createdMs + durationSec * 1000;
  }

  return undefined;
}

function formatTaskTimer(
  task: Record<string, unknown>,
  fallbackTime: unknown,
  resolvedExpiresAt?: number
): string {
  const timerObj =
    task.timer && typeof task.timer === 'object' && !Array.isArray(task.timer)
      ? (task.timer as Record<string, unknown>)
      : undefined;
  const rawStr =
    typeof task.remainingTime === 'string' && task.remainingTime.trim()
      ? task.remainingTime.trim()
      : typeof task.timer === 'string' && task.timer.trim()
      ? task.timer.trim()
      : typeof timerObj?.remainingTime === 'string' && timerObj.remainingTime.trim()
      ? timerObj.remainingTime.trim()
      : '';
  if (rawStr) return rawStr;

  const expMs = resolvedExpiresAt ?? computeTaskExpiresAt(task);
  if (expMs && expMs > Date.now()) {
    const totalSec = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return formatShortTime(fallbackTime);
}

function isNewLimitSubType(subType: unknown): boolean {
  const s = typeof subType === 'string' ? subType.toLowerCase() : '';
  return s.includes('limit');
}

function extractTaskText(task: Record<string, unknown>): string {
  const subType = typeof task.subType === 'string' ? task.subType : '';
  if (isNewLimitSubType(subType)) {
    return stripHtmlTags(
      (typeof task.text === 'string' && task.text) ||
        (typeof task.message === 'string' && task.message) ||
        'New limits unlocked — send a profile-based provo'
    );
  }
  if (task.category === 'management' || subType.startsWith('managementTask')) {
    return stripHtmlTags((typeof task.message === 'string' && task.message) || 'Management task');
  }
  if (subType === 'vipRuOnline') return 'VIP contact is online';
  if (subType === 'premiumRuOnline') return 'Premium contact is online';
  const subLower = subType.toLowerCase();
  if (subLower.includes('wink') || subLower.includes('like')) {
    return stripHtmlTags(
      (typeof task.text === 'string' && task.text) ||
        (typeof task.message === 'string' && task.message) ||
        'Sent a like or wink'
    );
  }
  return stripHtmlTags(
    (typeof task.text === 'string' && task.text) ||
      (typeof task.message === 'string' && task.message) ||
      'New incoming message'
  );
}

function taskSubTypeLabel(subType: unknown): string {
  const raw = typeof subType === 'string' ? subType : '';
  if (isNewLimitSubType(raw)) return 'New limits';
  const lower = raw.toLowerCase();
  if (lower.includes('wink') || lower.includes('like')) return 'Like / Wink';
  switch (raw) {
    case 'ruMail':
    case 'managementTaskMail':
      return 'Incoming Mail';
    case 'vipRuOnline':
      return 'VIP Online';
    case 'premiumRuOnline':
      return 'Premium Online';
    case 'giftEligible':
      return 'Gift eligible';
    case 'resend':
      return 'Resend';
    default:
      return 'Incoming';
  }
}

async function fetchRuProfileMap(
  sessionToken: string,
  pairs: Array<{tuId: number | string; ruId: number | string}>
): Promise<Map<string, Record<string, unknown>>> {
  const map = new Map<string, Record<string, unknown>>();
  if (pairs.length === 0) return map;

  const uniquePairs: Array<{tuId: number | string; ruId: number | string}> = [];
  const seen = new Set<string>();
  for (const p of pairs) {
    const key = `${p.tuId}_${p.ruId}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniquePairs.push(p);
    }
    if (uniquePairs.length >= 40) break;
  }

  try {
    const ruProfiles = await rpcCallBatch<Record<string, unknown>>(
      sessionToken,
      'v1/ru/profiles',
      uniquePairs
    );
    for (const p of ruProfiles) {
      const ruId = p.ruId ?? p.id;
      if (ruId !== undefined) {
        map.set(String(ruId), p);
      }
    }
  } catch {
    // non-fatal
  }
  return map;
}

export interface LiveInboxPage {
  conversations: Conversation[];
  nextCursor: string | null;
  listError?: string | null;
}

function extractListItems(
  resp: unknown,
  candidateKeys: string[]
): {items: Array<Record<string, unknown>>; nextCursor: string | null} {
  if (!resp) return {items: [], nextCursor: null};
  if (Array.isArray(resp)) {
    return {
      items: resp.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')),
      nextCursor: null,
    };
  }
  if (typeof resp !== 'object') return {items: [], nextCursor: null};
  const obj = resp as Record<string, unknown>;
  const nextCursor =
    typeof obj.nextCursor === 'string'
      ? obj.nextCursor
      : typeof obj.cursor === 'string'
      ? obj.cursor
      : null;

  for (const key of candidateKeys) {
    const val = obj[key];
    if (Array.isArray(val)) {
      return {
        items: val.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')),
        nextCursor,
      };
    }
  }
  return {items: [], nextCursor};
}

async function queryCommunicationList(
  sessionToken: string,
  payload: Record<string, unknown>
): Promise<{items: Array<Record<string, unknown>>; nextCursor: string | null}> {
  const resp = await rpcCallOne<Record<string, unknown>>(
    sessionToken,
    'v1/communication/list',
    payload
  );
  return extractListItems(resp, [
    'items',
    'communications',
    'conversations',
    'dialogs',
    'chats',
    'list',
    'rows',
    'records',
    'data',
  ]);
}

export async function fetchLiveInbox(
  sessionToken: string,
  tuIds: string[],
  cursor?: string | null
): Promise<LiveInboxPage> {
  const numericTuIds = tuIds.map(toNumericOrString);

  // 1. Fetch incoming queue tasks (only on first page)
  let incomingTasks: Array<Record<string, unknown>> = [];
  if (!cursor) {
    const taskSubTypes = [
      'ruMessage',
      'ruMail',
      'managementTaskDialog',
      'managementTaskMail',
      'likeOrWink',
      'wink',
      'like',
      'ruWink',
      'ruLike',
      'postLike',
      'photoLike',
      'newsfeedLike',
      'resend',
      'system',
      'vipRuOnline',
      'premiumRuOnline',
      'newLimits',
      'newLimit',
      'ruNewLimits',
      'giftEligible',
    ];
    const taskCandidatePayloads: Array<Record<string, unknown>> = [
      ...(numericTuIds.length > 0
        ? [
            {status: 'todo', limit: 50, dateOrder: 'asc', tuIds: numericTuIds},
            {status: 'todo', limit: 50, dateOrder: 'asc', subTypes: taskSubTypes, tuIds: numericTuIds},
          ]
        : []),
      {status: 'todo', limit: 50, dateOrder: 'asc'},
      {status: 'todo', limit: 50, dateOrder: 'asc', subTypes: taskSubTypes},
    ];

    for (const taskPayload of taskCandidatePayloads) {
      try {
        const taskResp = await rpcCallOne<Record<string, unknown>>(
          sessionToken,
          'v1/tasks/list',
          taskPayload
        );
        const extracted = extractListItems(taskResp, [
          'items',
          'tasks',
          'list',
          'rows',
          'records',
          'data',
        ]);
        if (extracted.items.length > 0) {
          incomingTasks = extracted.items;
          break;
        }
      } catch {
        // try next task list payload variant
      }
    }
  }

  // 2. Fetch old & active conversations across both chat and mail
  const listCandidatePayloads: Array<Record<string, unknown>> = [];
  if (numericTuIds.length > 0) {
    listCandidatePayloads.push({
      filter: 'all',
      channels: ['chat', 'mail'],
      limit: 50,
      tuIds: numericTuIds,
      ...(cursor ? {cursor} : {}),
    });
    listCandidatePayloads.push({
      filter: 'all',
      channels: ['chat', 'mail'],
      tuIds: numericTuIds,
      ...(cursor ? {cursor} : {}),
    });
    listCandidatePayloads.push({
      tuIds: numericTuIds,
      limit: 50,
      ...(cursor ? {cursor} : {}),
    });
  }
  listCandidatePayloads.push({
    filter: 'all',
    channels: ['chat', 'mail'],
    limit: 50,
    ...(cursor ? {cursor} : {}),
  });
  listCandidatePayloads.push({
    filter: 'all',
    channels: ['chat', 'mail'],
    ...(cursor ? {cursor} : {}),
  });
  listCandidatePayloads.push({
    limit: 50,
    ...(cursor ? {cursor} : {}),
  });
  listCandidatePayloads.push({
    ...(cursor ? {cursor} : {}),
  });

  let listItems: Array<Record<string, unknown>> = [];
  let nextCursor: string | null = null;
  let lastListError: string | null = null;
  let anyListCallSucceeded = false;

  for (const payload of listCandidatePayloads) {
    try {
      const page = await queryCommunicationList(sessionToken, payload);
      anyListCallSucceeded = true;
      lastListError = null;
      if (page.items.length > 0) {
        listItems = page.items;
        nextCursor = page.nextCursor;
        break;
      }
      if (page.nextCursor && !nextCursor) {
        nextCursor = page.nextCursor;
      }
    } catch (err) {
      lastListError = err instanceof Error ? err.message : 'Unable to load conversation list.';
    }
  }

  // Fallback: if single-call queries returned empty on first page with multiple profiles, batch per tuId
  if (listItems.length === 0 && numericTuIds.length > 0 && !cursor) {
    const batchVariants = [
      numericTuIds.map((tuId) => ({
        tuId,
        filter: 'all',
        channels: ['chat', 'mail'],
        limit: 50,
      })),
      numericTuIds.map((tuId) => ({
        tuId,
        limit: 50,
      })),
    ];
    for (const batchPayloads of batchVariants) {
      try {
        const batchResults = await rpcCallBatch<Record<string, unknown>>(
          sessionToken,
          'v1/communication/list',
          batchPayloads
        );
        const collected: Array<Record<string, unknown>> = [];
        for (const resItem of batchResults) {
          const extracted = extractListItems(resItem, [
            'items',
            'communications',
            'conversations',
            'dialogs',
            'chats',
            'list',
            'rows',
            'records',
            'data',
          ]);
          if (extracted.items.length > 0) {
            collected.push(...extracted.items);
            if (!nextCursor && extracted.nextCursor) {
              nextCursor = extracted.nextCursor;
            }
          }
        }
        if (collected.length > 0) {
          listItems = collected;
          anyListCallSucceeded = true;
          lastListError = null;
          break;
        }
      } catch {
        // try next batch variant
      }
    }
  }

  // 3. Collect all pairs to resolve client display names
  const resolveEntryIds = (entry: Record<string, unknown>) => {
    const tuObj = entry.tu as Record<string, unknown> | undefined;
    const ruObj = entry.ru as Record<string, unknown> | undefined;
    const rawTuId =
      entry.tuId ??
      entry.profileId ??
      tuObj?.tuId ??
      tuObj?.id ??
      (tuIds.length === 1 ? tuIds[0] : undefined);
    const rawRuId =
      entry.ruId ??
      entry.userId ??
      entry.clientId ??
      entry.recipientId ??
      entry.interlocutorId ??
      ruObj?.ruId ??
      ruObj?.id;
    return {
      tuId: rawTuId != null ? String(rawTuId) : null,
      ruId: rawRuId != null ? String(rawRuId) : null,
      tuObj,
      ruObj,
    };
  };

  const allPairs: Array<{tuId: number | string; ruId: number | string}> = [];
  for (const t of incomingTasks) {
    const {tuId, ruId} = resolveEntryIds(t);
    if (tuId != null && ruId != null) {
      allPairs.push({tuId: toNumericOrString(tuId), ruId: toNumericOrString(ruId)});
    }
  }
  for (const c of listItems) {
    const {tuId, ruId} = resolveEntryIds(c);
    if (tuId != null && ruId != null) {
      allPairs.push({tuId: toNumericOrString(tuId), ruId: toNumericOrString(ruId)});
    }
  }

  const profileMap = await fetchRuProfileMap(sessionToken, allPairs);
  const byUid = new Map<string, {conv: Conversation; sortMs: number; priority: number}>();

  // Map incoming tasks first so they sit at the top
  for (const task of incomingTasks) {
    const {tuId, ruId} = resolveEntryIds(task);
    if (!tuId || !ruId) continue;
    const rawTaskType = `${String(task.channel ?? '')} ${String(task.type ?? '')} ${String(task.subType ?? '')}`.toLowerCase();
    const channel: 'chat' | 'mail' =
      rawTaskType.includes('mail') || rawTaskType.includes('letter') || Boolean(task.mailId || task.letterId)
        ? 'mail'
        : 'chat';
    const uid = `${channel}_${tuId}_${ruId}`;
    const ruInfo = profileMap.get(ruId) ?? {};
    const clientName =
      (typeof ruInfo.name === 'string' && ruInfo.name) ||
      (typeof ruInfo.firstName === 'string' && ruInfo.firstName) ||
      `User #${ruId}`;
    const clientAvatar =
      (typeof ruInfo.avatarUrl === 'string' && ruInfo.avatarUrl) ||
      (typeof ruInfo.avatar === 'string' && ruInfo.avatar) ||
      (typeof ruInfo.photo === 'string' && ruInfo.photo) ||
      undefined;
    const previewText = extractTaskText(task);
    const taskTime = extractTaskIncomingTimeRaw(task);
    const taskCreatedAtMs = toTimestampMs(taskTime) || undefined;
    const taskIncomingTime = taskTime ? formatShortTime(taskTime) : undefined;
    const rawSubType = typeof task.subType === 'string' ? task.subType : '';
    const isNewLimitTask = isNewLimitSubType(rawSubType);
    const taskExpiresAt = computeTaskExpiresAt(task);
    if (taskExpiresAt !== undefined && taskExpiresAt <= Date.now()) {
      continue;
    }
    const taskLimits = extractCommunicationLimits([task, ruInfo]);

    byUid.set(uid, {
      priority: 1,
      sortMs: taskCreatedAtMs ?? 0,
      conv: {
        id: uid,
        profileId: tuId,
        tuId,
        ruId,
        channel,
        chatLimitsLeft: taskLimits.chatLimitsLeft,
        mailLimitsLeft: taskLimits.mailLimitsLeft,
        isIncomingTask: true,
        incomingLabel: taskSubTypeLabel(rawSubType),
        taskSubType: rawSubType || undefined,
        taskTimer: formatTaskTimer(task, taskTime, taskExpiresAt),
        taskExpiresAt,
        taskCreatedAtMs,
        taskIncomingTime,
        taskId: task.id != null ? String(task.id) : undefined,
        isNewLimit: isNewLimitTask,
        isVip: rawSubType === 'vipRuOnline' || Boolean(ruInfo.vip),
        isPremium: rawSubType === 'premiumRuOnline' || Boolean(ruInfo.premium),
        isGiftEligible: rawSubType === 'giftEligible',
        clientName,
        clientHandle: `id_${ruId}`,
        clientAvatar,
        clientTier: taskSubTypeLabel(rawSubType),
        isOnline: Boolean(ruInfo.online ?? ruInfo.isOnline),
        isBookmarked: false,
        unreadCount: 1,
        lastMessageTime: taskIncomingTime || formatShortTime(taskTime),
        lastMessageAtMs: taskCreatedAtMs,
        totalSpent: Number(ruInfo.spent ?? 0) || 0,
        note: '',
        messages: [
          {
            id: String(task.id ?? `task-${uid}`),
            sender: 'client',
            text: previewText,
            timestamp: taskIncomingTime || formatShortTime(taskTime),
            timestampMs: taskCreatedAtMs,
          },
        ],
      },
    });
  }

  // Merge old / existing conversations from communication/list
  for (const entry of listItems) {
    const {tuId, ruId, ruObj} = resolveEntryIds(entry);
    if (!tuId || !ruId) continue;
    const chatMeta = (entry.chat as Record<string, unknown> | undefined) ?? {};
    const mailMeta = (entry.mail as Record<string, unknown> | undefined) ?? {};
    const rawEntryChannel = String(entry.channel ?? entry.type ?? '').toLowerCase();
    const channel: 'chat' | 'mail' =
      rawEntryChannel === 'mail' ||
      rawEntryChannel === 'letter' ||
      (!entry.channel && mailMeta.lastLetterAt && !chatMeta.lastMessageAt)
        ? 'mail'
        : 'chat';
    const uid = `${channel}_${tuId}_${ruId}`;
    const ruInfo = profileMap.get(ruId) ?? ruObj ?? {};
    const lastMessage =
      (entry.lastMessage as Record<string, unknown> | undefined) ??
      (chatMeta.lastMessage as Record<string, unknown> | undefined) ??
      (mailMeta.lastLetter as Record<string, unknown> | undefined) ??
      {};

    const clientName =
      (typeof ruInfo.name === 'string' && ruInfo.name) ||
      (typeof ruInfo.firstName === 'string' && ruInfo.firstName) ||
      (typeof entry.ruName === 'string' && entry.ruName) ||
      (typeof entry.clientName === 'string' && entry.clientName) ||
      `User #${ruId}`;

    const clientAvatar =
      (typeof ruInfo.avatarUrl === 'string' && ruInfo.avatarUrl) ||
      (typeof ruInfo.avatar === 'string' && ruInfo.avatar) ||
      (typeof ruInfo.photo === 'string' && ruInfo.photo) ||
      undefined;

    const lastText = stripHtmlTags(
      (typeof lastMessage.text === 'string' && lastMessage.text) ||
        (typeof lastMessage.body === 'string' && lastMessage.body) ||
        (typeof lastMessage.message === 'string' && lastMessage.message) ||
        (typeof entry.lastText === 'string' && entry.lastText) ||
        (channel === 'mail' ? 'Open mail history' : 'Open chat history')
    );

    const lastTimeRaw =
      lastMessage.createdAt ??
      chatMeta.lastMessageAt ??
      mailMeta.lastLetterAt ??
      entry.lastAt ??
      entry.updatedAt ??
      entry.createdAt;

    const unreadCount = Number(entry.unreadCount ?? chatMeta.unreadCount ?? 0) || 0;
    const isBookmarked = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, [
      'saved',
      'isSaved',
      'pinned',
      'isPinned',
      'starred',
      'bookmarked',
      'favorite',
    ]);
    const isOnline = Boolean(ruInfo.online ?? ruInfo.isOnline ?? entry.isOnline);
    const isVip = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['vip', 'isVip']);
    const isPremium = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['premium', 'isPremium']);
    const isNewLimit = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, [
      'newLimit',
      'newLimits',
      'new_limits',
      'hasNewLimit',
    ]);
    const isGiftEligible = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, [
      'giftEligible',
      'gift_eligible',
      'canGift',
    ]);
    const isUnanswered =
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['unanswered', 'waitingReply']) ||
      (lastMessage.author === 'ru' && unreadCount > 0);
    const isTuHistory = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['tuHistory', 'tu_history']);
    const isRu24 = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['ru24', 'ru_24']);
    const isManuallySent = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, [
      'manuallySent',
      'manually_sent',
    ]);
    const isBlocked = hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['blocked', 'isBlocked']);
    const tier = isVip
      ? 'VIP'
      : isPremium
      ? 'Premium'
      : isNewLimit
      ? 'New limits'
      : channel === 'mail'
      ? 'Mail'
      : 'Member';

    const entryLimits = extractCommunicationLimits([entry, ruInfo]);

    const existing = byUid.get(uid);
    if (existing) {
      const fallbackCreatedMs = toTimestampMs(lastTimeRaw) || undefined;
      const fallbackTimeStr = lastTimeRaw ? formatShortTime(lastTimeRaw) : undefined;
      byUid.set(uid, {
        ...existing,
        conv: {
          ...existing.conv,
          clientAvatar: existing.conv.clientAvatar || clientAvatar,
          chatLimitsLeft: entryLimits.chatLimitsLeft ?? existing.conv.chatLimitsLeft,
          mailLimitsLeft: entryLimits.mailLimitsLeft ?? existing.conv.mailLimitsLeft,
          taskCreatedAtMs: existing.conv.taskCreatedAtMs ?? fallbackCreatedMs,
          taskIncomingTime:
            existing.conv.taskIncomingTime && existing.conv.taskIncomingTime !== 'Now'
              ? existing.conv.taskIncomingTime
              : fallbackTimeStr,
          lastMessageTime:
            existing.conv.lastMessageTime && existing.conv.lastMessageTime !== 'Now'
              ? existing.conv.lastMessageTime
              : fallbackTimeStr || existing.conv.lastMessageTime,
          lastMessageAtMs: existing.conv.lastMessageAtMs ?? fallbackCreatedMs,
          isBookmarked,
          isOnline: existing.conv.isOnline || isOnline,
          isVip: existing.conv.isVip || isVip,
          isPremium: existing.conv.isPremium || isPremium,
          isNewLimit: existing.conv.isNewLimit || isNewLimit,
          isGiftEligible: existing.conv.isGiftEligible || isGiftEligible,
          isUnanswered: existing.conv.isUnanswered || isUnanswered,
          isTuHistory: existing.conv.isTuHistory || isTuHistory,
          isRu24: existing.conv.isRu24 || isRu24,
          isManuallySent: existing.conv.isManuallySent || isManuallySent,
          isBlocked: existing.conv.isBlocked || isBlocked,
          totalSpent: existing.conv.totalSpent || Number(entry.spent ?? ruInfo.spent ?? 0) || 0,
          note: typeof entry.note === 'string' ? entry.note : existing.conv.note,
        },
      });
    } else {
      const fromOperator =
        lastMessage.author !== undefined
          ? lastMessage.author !== 'ru'
          : Boolean(entry.lastIsHuman);

      byUid.set(uid, {
        priority: 0,
        sortMs: toTimestampMs(lastTimeRaw),
        conv: {
          id: uid,
          profileId: tuId,
          tuId,
          ruId,
          channel,
          chatLimitsLeft: entryLimits.chatLimitsLeft,
          mailLimitsLeft: entryLimits.mailLimitsLeft,
          isIncomingTask: false,
          clientName,
          clientHandle: `id_${ruId}`,
          clientAvatar,
          clientTier: tier,
          isOnline,
          isBookmarked,
          isNewLimit,
          isVip,
          isPremium,
          isGiftEligible,
          isUnanswered,
          isTuHistory,
          isRu24,
          isManuallySent,
          isBlocked,
          unreadCount,
          lastMessageTime: formatShortTime(lastTimeRaw),
          lastMessageAtMs: toTimestampMs(lastTimeRaw) || undefined,
          totalSpent: Number(entry.spent ?? ruInfo.spent ?? 0) || 0,
          note: typeof entry.note === 'string' ? entry.note : '',
          messages: [
            {
              id: String(lastMessage.id ?? `preview-${uid}`),
              sender: fromOperator ? 'operator' : 'client',
              text: lastText,
              timestamp: formatShortTime(lastTimeRaw),
              timestampMs: toTimestampMs(lastTimeRaw) || undefined,
            },
          ],
        },
      });
    }
  }

  const sorted = Array.from(byUid.values())
    .sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority;
      return b.sortMs - a.sortMs;
    })
    .map((x) => x.conv);

  return {
    conversations: sorted,
    nextCursor,
    listError: !anyListCallSucceeded ? lastListError : null,
  };
}

function readNumericCount(value: unknown, depth = 0): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }
  }
  if (depth < 2 && value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const k of [
      'left',
      'remaining',
      'available',
      'availableCount',
      'count',
      'limit',
      'limits',
      'limitsLeft',
      'messagesLeft',
      'mailsLeft',
      'lettersLeft',
      'balance',
      'value',
    ]) {
      const nested = readNumericCount(obj[k], depth + 1);
      if (nested !== undefined) return nested;
    }
    const total = typeof obj.total === 'number' ? obj.total : typeof obj.max === 'number' ? obj.max : undefined;
    const used = typeof obj.used === 'number' ? obj.used : undefined;
    if (total !== undefined && used !== undefined && total >= used) {
      return Math.floor(total - used);
    }
  }
  return undefined;
}

function extractLimitFromObj(
  obj: Record<string, unknown> | undefined,
  keys: string[]
): number | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = readNumericCount(obj[key]);
    if (val !== undefined) return val;
  }
  return undefined;
}

function extractCommunicationLimits(sources: Array<Record<string, unknown> | undefined>): {
  chatLimitsLeft?: number;
  mailLimitsLeft?: number;
} {
  let chatLimitsLeft: number | undefined;
  let mailLimitsLeft: number | undefined;

  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const chatMeta = src.chat as Record<string, unknown> | undefined;
    const mailMeta =
      (src.mail as Record<string, unknown> | undefined) ??
      (src.letter as Record<string, unknown> | undefined) ??
      (src.letters as Record<string, unknown> | undefined);
    const limitsMeta =
      (src.limits as Record<string, unknown> | undefined) ??
      (src.balance as Record<string, unknown> | undefined) ??
      (src.quota as Record<string, unknown> | undefined) ??
      (src.quotas as Record<string, unknown> | undefined) ??
      (src.counters as Record<string, unknown> | undefined);

    if (chatLimitsLeft === undefined) {
      chatLimitsLeft =
        extractLimitFromObj(chatMeta, [
          'limitsLeft',
          'messagesLeft',
          'limitLeft',
          'limits',
          'limit',
          'remaining',
          'left',
          'available',
          'availableCount',
          'availableMessages',
          'messagesRemaining',
          'freeMessages',
          'freeCount',
          'balance',
          'count',
        ]) ??
        extractLimitFromObj(src, [
          'chatLimitsLeft',
          'chatLimitLeft',
          'remainingChatLimits',
          'chatLimits',
          'chatLimit',
          'messagesLeft',
          'messagesRemaining',
          'availableMessages',
          'messageLimits',
          'messageLimit',
          'chatMessagesLeft',
          'chatAvailable',
          'chatBalance',
          'chatCount',
          'freeMessages',
          'limitsLeft',
        ]) ??
        extractLimitFromObj(limitsMeta, [
          'chat',
          'chats',
          'chatLeft',
          'messages',
          'message',
          'messagesLeft',
          'chatLimits',
          'chatLimit',
          'chatMessages',
          'freeChat',
        ]);
    }

    if (mailLimitsLeft === undefined) {
      mailLimitsLeft =
        extractLimitFromObj(mailMeta, [
          'limitsLeft',
          'mailsLeft',
          'lettersLeft',
          'limitLeft',
          'limits',
          'limit',
          'remaining',
          'left',
          'available',
          'availableCount',
          'availableLetters',
          'availableMails',
          'lettersRemaining',
          'mailsRemaining',
          'freeLetters',
          'freeMails',
          'freeCount',
          'balance',
          'count',
        ]) ??
        extractLimitFromObj(src, [
          'mailLimitsLeft',
          'mailLimitLeft',
          'remainingMailLimits',
          'mailLimits',
          'mailLimit',
          'mailsLeft',
          'mailsRemaining',
          'availableMails',
          'mailAvailable',
          'mailBalance',
          'lettersLeft',
          'lettersRemaining',
          'availableLetters',
          'letterLimits',
          'letterLimit',
          'mailCount',
          'lettersCount',
          'freeMails',
          'freeLetters',
        ]) ??
        extractLimitFromObj(limitsMeta, [
          'mail',
          'mails',
          'mailLeft',
          'mailsLeft',
          'letter',
          'letters',
          'lettersLeft',
          'mailLimits',
          'mailLimit',
          'letterLimits',
          'freeMail',
        ]);
    }
  }

  return {chatLimitsLeft, mailLimitsLeft};
}

function hasEntryFlag(
  entry: Record<string, unknown>,
  ruInfo: Record<string, unknown>,
  chatMeta: Record<string, unknown>,
  mailMeta: Record<string, unknown>,
  keys: string[]
): boolean {
  const lowerKeys = new Set(keys.map((k) => k.toLowerCase()));
  const checkArray = (arr: unknown) =>
    Array.isArray(arr) &&
    arr.some((item) => typeof item === 'string' && lowerKeys.has(item.toLowerCase()));

  if (checkArray(entry.flags) || checkArray(entry.tags) || checkArray(entry.labels)) {
    return true;
  }

  const flagObj =
    entry.flags && typeof entry.flags === 'object' && !Array.isArray(entry.flags)
      ? (entry.flags as Record<string, unknown>)
      : {};

  for (const key of keys) {
    if (
      Boolean(flagObj[key]) ||
      Boolean(entry[key]) ||
      Boolean(chatMeta[key]) ||
      Boolean(mailMeta[key]) ||
      Boolean(ruInfo[key])
    ) {
      return true;
    }
  }
  return false;
}

const SERVER_FILTER_SLUGS: Partial<Record<ChatFilter, string[]>> = {
  active: ['active'],
  vip: ['vip'],
  premium: ['premium'],
  saved: ['saved', 'starred', 'pinned', 'bookmarked'],
  bookmarked: ['saved', 'starred', 'pinned', 'bookmarked'],
  unanswered: ['unanswered'],
  new_limits: ['newLimits', 'new_limits', 'newLimit'],
  gift_eligible: ['giftEligible', 'gift_eligible'],
  tu_history: ['tuHistory', 'tu_history'],
  ru_24: ['ru24', 'ru_24'],
  manually_sent: ['manuallySent', 'manually_sent'],
  blocked: ['blocked'],
};

function mapListEntryToConversation(
  entry: Record<string, unknown>,
  tuIds: string[],
  profileMap: Map<string, Record<string, unknown>>,
  forcedFilter?: ChatFilter
): Conversation | null {
  const tuObj = entry.tu as Record<string, unknown> | undefined;
  const ruObj = entry.ru as Record<string, unknown> | undefined;
  const rawTuId =
    entry.tuId ??
    entry.profileId ??
    tuObj?.tuId ??
    tuObj?.id ??
    (tuIds.length === 1 ? tuIds[0] : undefined);
  const rawRuId =
    entry.ruId ??
    entry.userId ??
    entry.clientId ??
    entry.recipientId ??
    entry.interlocutorId ??
    ruObj?.ruId ??
    ruObj?.id;

  const tuId = rawTuId != null ? String(rawTuId) : '';
  const ruId = rawRuId != null ? String(rawRuId) : '';
  if (!tuId || !ruId) return null;

  const chatMeta = (entry.chat as Record<string, unknown> | undefined) ?? {};
  const mailMeta = (entry.mail as Record<string, unknown> | undefined) ?? {};
  const rawEntryChannel = String(entry.channel ?? entry.type ?? '').toLowerCase();
  const channel: 'chat' | 'mail' =
    rawEntryChannel === 'mail' ||
    rawEntryChannel === 'letter' ||
    (!entry.channel && mailMeta.lastLetterAt && !chatMeta.lastMessageAt)
      ? 'mail'
      : 'chat';
  const uid = `${channel}_${tuId}_${ruId}`;
  const ruInfo = profileMap.get(ruId) ?? ruObj ?? {};
  const lastMessage =
    (entry.lastMessage as Record<string, unknown> | undefined) ??
    (chatMeta.lastMessage as Record<string, unknown> | undefined) ??
    (mailMeta.lastLetter as Record<string, unknown> | undefined) ??
    {};
  const lastTimeRaw =
    lastMessage.createdAt ??
    chatMeta.lastMessageAt ??
    mailMeta.lastLetterAt ??
    entry.lastAt ??
    entry.updatedAt ??
    entry.createdAt;
  const clientName =
    (typeof ruInfo.name === 'string' && ruInfo.name) ||
    (typeof ruInfo.firstName === 'string' && ruInfo.firstName) ||
    (typeof entry.ruName === 'string' && entry.ruName) ||
    (typeof entry.clientName === 'string' && entry.clientName) ||
    `User #${ruId}`;
  const clientAvatar =
    (typeof ruInfo.avatarUrl === 'string' && ruInfo.avatarUrl) ||
    (typeof ruInfo.avatar === 'string' && ruInfo.avatar) ||
    (typeof ruInfo.photo === 'string' && ruInfo.photo) ||
    undefined;
  const lastText = stripHtmlTags(
    (typeof lastMessage.text === 'string' && lastMessage.text) ||
      (typeof lastMessage.body === 'string' && lastMessage.body) ||
      (typeof lastMessage.message === 'string' && lastMessage.message) ||
      (typeof entry.lastText === 'string' && entry.lastText) ||
      (channel === 'mail' ? 'Open mail history' : 'Open chat history')
  );

  const isSavedFilter = forcedFilter === 'saved' || forcedFilter === 'bookmarked';
  const entryLimits = extractCommunicationLimits([entry, ruInfo]);

  return {
    id: uid,
    profileId: tuId,
    tuId,
    ruId,
    channel,
    chatLimitsLeft: entryLimits.chatLimitsLeft,
    mailLimitsLeft: entryLimits.mailLimitsLeft,
    isIncomingTask: forcedFilter === 'new_limits',
    incomingLabel: forcedFilter === 'new_limits' ? 'New limits' : undefined,
    isNewLimit:
      forcedFilter === 'new_limits' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, [
        'newLimit',
        'newLimits',
        'new_limits',
        'hasNewLimit',
      ]),
    isVip: forcedFilter === 'vip' || hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['vip', 'isVip']),
    isPremium:
      forcedFilter === 'premium' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['premium', 'isPremium']),
    isBookmarked:
      isSavedFilter ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, [
        'saved',
        'isSaved',
        'pinned',
        'isPinned',
        'starred',
        'bookmarked',
        'favorite',
      ]),
    isUnanswered:
      forcedFilter === 'unanswered' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['unanswered', 'waitingReply']),
    isGiftEligible:
      forcedFilter === 'gift_eligible' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['giftEligible', 'gift_eligible', 'canGift']),
    isTuHistory:
      forcedFilter === 'tu_history' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['tuHistory', 'tu_history']),
    isRu24:
      forcedFilter === 'ru_24' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['ru24', 'ru_24']),
    isManuallySent:
      forcedFilter === 'manually_sent' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['manuallySent', 'manually_sent']),
    isBlocked:
      forcedFilter === 'blocked' ||
      hasEntryFlag(entry, ruInfo, chatMeta, mailMeta, ['blocked', 'isBlocked']),
    clientName,
    clientHandle: `id_${ruId}`,
    clientAvatar,
    clientTier: forcedFilter === 'new_limits' ? 'New limits' : 'Member',
    isOnline: Boolean(ruInfo.online ?? ruInfo.isOnline ?? entry.isOnline),
    unreadCount: Number(entry.unreadCount ?? chatMeta.unreadCount ?? 0) || 0,
    lastMessageTime: formatShortTime(lastTimeRaw),
    lastMessageAtMs: toTimestampMs(lastTimeRaw) || undefined,
    totalSpent: Number(entry.spent ?? ruInfo.spent ?? 0) || 0,
    note: typeof entry.note === 'string' ? entry.note : '',
    messages: [
      {
        id: String(lastMessage.id ?? `preview-${uid}`),
        sender: lastMessage.author === 'ru' ? 'client' : 'operator',
        text: lastText,
        timestamp: formatShortTime(lastTimeRaw),
        timestampMs: toTimestampMs(lastTimeRaw) || undefined,
      },
    ],
  };
}

export async function fetchFilteredDialogs(
  sessionToken: string,
  tuIds: string[],
  filter: ChatFilter
): Promise<Conversation[]> {
  const candidateFilters = SERVER_FILTER_SLUGS[filter];
  if (!candidateFilters || candidateFilters.length === 0) return [];
  const numericTuIds = tuIds.map(toNumericOrString);
  const candidatePayloads: Array<Record<string, unknown>> = [];

  candidateFilters.forEach((filterSlug, slugIdx) => {
    if (numericTuIds.length > 0) {
      candidatePayloads.push({
        filter: filterSlug,
        channels: ['chat', 'mail'],
        limit: 50,
        tuIds: numericTuIds,
      });
      if (slugIdx === 0) {
        candidatePayloads.push({
          filter: filterSlug,
          channels: ['chat'],
          limit: 50,
          tuIds: numericTuIds,
        });
        candidatePayloads.push({
          filter: filterSlug,
          channel: 'chat',
          limit: 50,
          tuIds: numericTuIds,
        });
      }
      candidatePayloads.push({
        filter: filterSlug,
        tuIds: numericTuIds,
        limit: 50,
      });
    }
    candidatePayloads.push({
      filter: filterSlug,
      channels: ['chat', 'mail'],
      limit: 50,
    });
    if (slugIdx === 0) {
      candidatePayloads.push({
        filter: filterSlug,
        channels: ['chat'],
        limit: 50,
      });
      candidatePayloads.push({
        filter: filterSlug,
        channel: 'chat',
        limit: 50,
      });
    }
    candidatePayloads.push({
      filter: filterSlug,
      limit: 50,
    });
  });

  // Also test boolean / array / type variants for saved & special lists
  if (filter === 'saved' || filter === 'bookmarked') {
    if (numericTuIds.length > 0) {
      candidatePayloads.push({saved: true, channels: ['chat', 'mail'], limit: 50, tuIds: numericTuIds});
      candidatePayloads.push({isSaved: true, channels: ['chat', 'mail'], limit: 50, tuIds: numericTuIds});
      candidatePayloads.push({pinned: true, channels: ['chat', 'mail'], limit: 50, tuIds: numericTuIds});
      candidatePayloads.push({starred: true, channels: ['chat', 'mail'], limit: 50, tuIds: numericTuIds});
      candidatePayloads.push({filters: ['saved'], channels: ['chat', 'mail'], limit: 50, tuIds: numericTuIds});
      candidatePayloads.push({type: 'saved', tuIds: numericTuIds, limit: 50});
    }
    candidatePayloads.push({saved: true, limit: 50});
    candidatePayloads.push({isSaved: true, limit: 50});
    candidatePayloads.push({pinned: true, limit: 50});
    candidatePayloads.push({starred: true, limit: 50});
    candidatePayloads.push({filters: ['saved'], limit: 50});
    candidatePayloads.push({type: 'saved', limit: 50});
  }

  let matchedItems: Array<Record<string, unknown>> = [];
  for (const payload of candidatePayloads) {
    try {
      const page = await queryCommunicationList(sessionToken, payload);
      if (page.items.length > 0) {
        matchedItems = page.items;
        break;
      }
    } catch {
      // try next payload variant
    }
  }

  // Batch per tuId fallback if single-call variants returned empty
  if (matchedItems.length === 0 && numericTuIds.length > 0) {
    const primarySlug = candidateFilters[0];
    const batchVariants = [
      numericTuIds.map((tuId) => ({
        tuId,
        filter: primarySlug,
        channels: ['chat', 'mail'],
        limit: 50,
      })),
      numericTuIds.map((tuId) => ({
        tuId,
        filter: primarySlug,
        limit: 50,
      })),
      ...(filter === 'saved' || filter === 'bookmarked'
        ? [
            numericTuIds.map((tuId) => ({
              tuId,
              saved: true,
              limit: 50,
            })),
          ]
        : []),
    ];

    for (const batchPayloads of batchVariants) {
      try {
        const batchResults = await rpcCallBatch<Record<string, unknown>>(
          sessionToken,
          'v1/communication/list',
          batchPayloads
        );
        const collected: Array<Record<string, unknown>> = [];
        for (const resItem of batchResults) {
          const extracted = extractListItems(resItem, [
            'items',
            'communications',
            'conversations',
            'dialogs',
            'chats',
            'list',
            'rows',
            'records',
            'data',
          ]);
          if (extracted.items.length > 0) {
            collected.push(...extracted.items);
          }
        }
        if (collected.length > 0) {
          matchedItems = collected;
          break;
        }
      } catch {
        // try next batch variant
      }
    }
  }

  if (matchedItems.length === 0) return [];

  const pairs: Array<{tuId: number | string; ruId: number | string}> = [];
  for (const item of matchedItems) {
    const tuObj = item.tu as Record<string, unknown> | undefined;
    const ruObj = item.ru as Record<string, unknown> | undefined;
    const tuId = item.tuId ?? item.profileId ?? tuObj?.tuId ?? tuObj?.id ?? tuIds[0];
    const ruId =
      item.ruId ??
      item.userId ??
      item.clientId ??
      item.recipientId ??
      item.interlocutorId ??
      ruObj?.ruId ??
      ruObj?.id;
    if (tuId != null && ruId != null) {
      pairs.push({tuId: toNumericOrString(String(tuId)), ruId: toNumericOrString(String(ruId))});
    }
  }
  const profileMap = await fetchRuProfileMap(sessionToken, pairs);

  return matchedItems
    .map((entry) => mapListEntryToConversation(entry, tuIds, profileMap, filter))
    .filter((c): c is Conversation => Boolean(c));
}

export async function fetchLiveMessages(
  sessionToken: string,
  tuId: string,
  ruId: string,
  channel: 'chat' | 'mail' = 'chat'
): Promise<ChatMessage[]> {
  const operation = channel === 'mail' ? 'v1/mail/letters' : 'v1/chat/messages';
  const basePair = {
    tuId: toNumericOrString(tuId),
    ruId: toNumericOrString(ruId),
  };

  let resp: Record<string, unknown>;
  try {
    resp = await rpcCallOne<Record<string, unknown>>(sessionToken, operation, {
      ...basePair,
      limit: 50,
    });
  } catch {
    resp = await rpcCallOne<Record<string, unknown>>(sessionToken, operation, basePair);
  }

  const {items} = extractListItems(resp, [
    'items',
    'messages',
    'letters',
    'list',
    'rows',
    'data',
  ]);
  const mapped = items.map((m, idx) => {
    // Helper App uses author === 'ru' for client messages and 'tu' for operator messages
    const isClient =
      m.author !== undefined
        ? m.author === 'ru'
        : m.sender !== undefined
        ? m.sender === 'ru'
        : m.from !== undefined
        ? m.from === 'ru'
        : m.isFromTu !== true && m.direction !== 'out';

    const text = stripHtmlTags(
      (typeof m.text === 'string' && m.text) ||
        (typeof m.body === 'string' && m.body) ||
        (typeof m.message === 'string' && m.message) ||
        (typeof m.content === 'string' && m.content) ||
        ''
    );

    const mediaObj = m.media as Record<string, unknown> | undefined;
    const mediaUrl =
      typeof m.url === 'string'
        ? m.url
        : typeof mediaObj?.url === 'string'
        ? mediaObj.url
        : undefined;

    const rawTime = m.createdAt ?? m.dateCreated ?? m.timestamp;

    return {
      msg: {
        id: String(m.id ?? `m-${idx}`),
        sender: isClient ? ('client' as const) : ('operator' as const),
        text: text || (mediaUrl ? 'Sent an attachment' : ''),
        timestamp: formatShortTime(rawTime),
        timestampMs: toTimestampMs(rawTime) || undefined,
        media: mediaUrl
          ? {
              type: 'photo' as const,
              title: typeof m.title === 'string' ? m.title : 'Attachment',
              url: mediaUrl,
            }
          : undefined,
      },
      sortMs: toTimestampMs(rawTime),
      sortId: Number(m.id) || idx,
    };
  });

  mapped.sort((a, b) => {
    if (a.sortMs && b.sortMs && a.sortMs !== b.sortMs) {
      return a.sortMs - b.sortMs;
    }
    return a.sortId - b.sortId;
  });

  return mapped.map((x) => x.msg);
}

export async function sendLiveMessage(
  sessionToken: string,
  tuId: string,
  ruId: string,
  text: string,
  channel: 'chat' | 'mail' = 'chat',
  taskId?: string,
  asset?: MediaAsset,
  extraAssets?: MediaAsset[],
  subject?: string
): Promise<string | null> {
  const numTu = toNumericOrString(tuId);
  const numRu = toNumericOrString(ruId);
  const combinedAssets = [
    ...(asset ? [asset] : []),
    ...(extraAssets ?? []),
  ].filter((item, index, arr) => arr.findIndex((a) => a.id === item.id) === index);

  let sentId: string | null = null;
  if (channel === 'mail') {
    const cleanPlainText = stripHtmlTags(text);
    const hasUnresolvedMedia = combinedAssets.some((a) => a.type === 'photo' || a.type === 'video');
    const mailMedia = combinedAssets.filter(
      (a) => (a.type === 'photo' || a.type === 'video') && !/^(photo|video|audio)-/.test(a.id)
    );
    if (hasUnresolvedMedia && mailMedia.length === 0) {
      throw new Error('Selected media are missing real Vault IDs — tap Fetch Media and pick approved photos.');
    }

    const resolveMediaId = (a: MediaAsset): string | number =>
      a.rawId !== undefined ? a.rawId : toNumericOrString(a.id);

    const mediaObjects = mailMedia.map((a) => ({id: resolveMediaId(a), type: a.type}));
    const photoIds = mailMedia.filter((a) => a.type === 'photo').map(resolveMediaId);
    const videoIds = mailMedia.filter((a) => a.type === 'video').map(resolveMediaId);
    const allMediaIds = mailMedia.map(resolveMediaId);
    const cleanSubject = subject ? stripHtmlTags(subject) : '';

    // Official v1/mail/send schema: { tuId, ruId, text, media?: [{ id, type }] } (no HTML tags, no subject field)
    const mailPayloads: Array<Record<string, unknown>> = [
      {
        tuId: numTu,
        ruId: numRu,
        text: cleanPlainText,
        ...(mediaObjects.length > 0 ? {media: mediaObjects} : {}),
      },
    ];
    if (cleanSubject) {
      mailPayloads.push({
        tuId: numTu,
        ruId: numRu,
        text: cleanPlainText,
        subject: cleanSubject,
        ...(mediaObjects.length > 0 ? {media: mediaObjects} : {}),
      });
    }
    if (mediaObjects.length > 0) {
      mailPayloads.push({
        tuId: numTu,
        ruId: numRu,
        text: cleanPlainText,
        ...(photoIds.length > 0 ? {photos: photoIds} : {}),
        ...(videoIds.length > 0 ? {videos: videoIds} : {}),
      });
      mailPayloads.push({
        tuId: numTu,
        ruId: numRu,
        text: cleanPlainText,
        mediaIds: allMediaIds,
      });
    }

    let lastErr: unknown = null;
    let sentOk = false;
    for (let i = 0; i < mailPayloads.length; i++) {
      try {
        const resp = await rpcCallOne<{
          id?: string | number | null;
          letterId?: string | number | null;
          mailId?: string | number | null;
          ok?: boolean;
          success?: boolean;
          message?: string;
        }>(sessionToken, 'v1/mail/send', mailPayloads[i]);
        if (resp.ok === false || resp.success === false) {
          throw new Error(resp.message || 'Upstream rejected mail delivery.');
        }
        sentId =
          resp.id != null
            ? String(resp.id)
            : resp.letterId != null
            ? String(resp.letterId)
            : resp.mailId != null
            ? String(resp.mailId)
            : null;
        sentOk = true;
        break;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        const isSchemaValidationErr =
          msg.includes('400') ||
          msg.includes('422') ||
          msg.includes('invalid') ||
          msg.includes('required') ||
          msg.includes('unknown') ||
          msg.includes('unexpected') ||
          msg.includes('validation') ||
          msg.includes('subject') ||
          msg.includes('media') ||
          msg.includes('photos');
        if (!isSchemaValidationErr || i === mailPayloads.length - 1) {
          throw err;
        }
      }
    }
    if (!sentOk && lastErr) {
      throw lastErr;
    }
  } else {
    if (text) {
      const resp = await rpcCallOne<{id?: string | number | null}>(
        sessionToken,
        'v1/chat/send',
        {
          tuId: numTu,
          ruId: numRu,
          kind: 'text',
          text,
        }
      );
      sentId = resp.id != null ? String(resp.id) : null;
    }

    for (const mediaItem of combinedAssets) {
      const mediaResp = await rpcCallOne<{id?: string | number | null}>(
        sessionToken,
        'v1/chat/send',
        {
          tuId: numTu,
          ruId: numRu,
          kind: 'media',
          media: [{id: toNumericOrString(mediaItem.id), type: mediaItem.type}],
        }
      );
      sentId = sentId ?? (mediaResp.id != null ? String(mediaResp.id) : null);
    }
  }

  if (taskId) {
    await rpcCallOne(sessionToken, 'v1/tasks/close', {
      tuId: numTu,
      taskId: toNumericOrString(taskId),
    }).catch(() => undefined);
  }

  return sentId;
}

function mapRawMediaItem(
  item: Record<string, unknown>,
  tuId: string,
  fallbackType: 'photo' | 'video' | 'audio',
  idx: number,
  albumMap?: Map<string, string>
): MediaAsset {
  const albumObj = item.album as Record<string, unknown> | undefined;
  const rawType = typeof item.type === 'string' ? item.type.toLowerCase() : '';
  const resolvedType: 'photo' | 'video' | 'audio' = rawType.includes('video')
    ? 'video'
    : rawType.includes('audio') || rawType.includes('voice')
    ? 'audio'
    : fallbackType;
  const url =
    (typeof item.previewUrl === 'string' && item.previewUrl) ||
    (typeof item.thumbUrl === 'string' && item.thumbUrl) ||
    (typeof item.thumbnailUrl === 'string' && item.thumbnailUrl) ||
    (typeof item.url === 'string' && item.url) ||
    (typeof item.fileUrl === 'string' && item.fileUrl) ||
    (typeof item.src === 'string' && item.src) ||
    undefined;

  const rawAlbumId = item.albumId ?? item.folderId ?? albumObj?.id;
  const mappedAlbumName = rawAlbumId != null ? albumMap?.get(String(rawAlbumId)) : undefined;
  const albumName =
    mappedAlbumName ||
    (typeof item.albumTitle === 'string' && item.albumTitle.trim()) ||
    (typeof item.albumName === 'string' && item.albumName.trim()) ||
    (typeof albumObj?.title === 'string' && albumObj.title.trim()) ||
    (typeof albumObj?.name === 'string' && albumObj.name.trim()) ||
    (typeof item.folder === 'string' && item.folder.trim()) ||
    (typeof item.category === 'string' && item.category.trim()) ||
    'All Photos';

  const rawIdCandidate = item.id ?? item.mediaId;
  const rawId =
    typeof rawIdCandidate === 'string' || typeof rawIdCandidate === 'number'
      ? rawIdCandidate
      : undefined;
  const rawStatus =
    typeof item.status === 'string'
      ? item.status
      : typeof item.approvalStatus === 'string'
      ? item.approvalStatus
      : undefined;
  const tags = Array.isArray(item.tags)
    ? item.tags.filter((t): t is string => typeof t === 'string')
    : undefined;

  const normalizedStatus = rawStatus?.toLowerCase() ?? '';
  const lowerTags = (tags ?? []).map((t) => t.toLowerCase());
  const statusLabel = lowerTags.includes('specialplus')
    ? 'Special+'
    : lowerTags.includes('special')
    ? 'Special'
    : lowerTags.includes('prespecial')
    ? 'Pre-special'
    : normalizedStatus === 'ready' || normalizedStatus === 'approved'
    ? 'Approved'
    : normalizedStatus === 'moderation' || normalizedStatus === 'pending'
    ? 'Moderation'
    : normalizedStatus === 'declined' || normalizedStatus === 'rejected'
    ? 'Declined'
    : rawStatus || 'Approved';

  return {
    id: String(rawIdCandidate ?? `${resolvedType}-${tuId}-${idx}`),
    rawId,
    status: rawStatus,
    tags,
    album: albumName,
    title:
      (typeof item.title === 'string' && item.title) ||
      (typeof item.name === 'string' && item.name) ||
      (typeof item.caption === 'string' && item.caption) ||
      `${resolvedType === 'video' ? 'Video' : resolvedType === 'audio' ? 'Audio' : 'Photo'} #${idx + 1}`,
    type: resolvedType,
    profileId: String(item.tuId ?? tuId),
    url,
    durationOrSize:
      (typeof item.duration === 'string' && item.duration) || statusLabel,
    price: typeof item.price === 'number' ? item.price : undefined,
  };
}

const MEDIA_LIST_KEYS = ['items', 'media', 'files', 'list', 'rows', 'data'];

async function fetchMediaPagesForType(
  sessionToken: string,
  tuId: string,
  mediaType?: 'photo' | 'video' | 'audio',
  albumMap?: Map<string, string>
): Promise<MediaAsset[]> {
  const numTu = toNumericOrString(tuId);
  const collected: MediaAsset[] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  let offset = 0;
  let useOffsetMode = false;
  let useReadyFilter = true;

  for (let page = 0; page < 25; page++) {
    const candidatePayloads: Array<{payload: Record<string, unknown>; withReady: boolean}> = [];
    if (page === 0) {
      if (mediaType) {
        candidatePayloads.push({
          payload: {tuId: numTu, type: mediaType, statuses: ['ready'], limit: 100},
          withReady: true,
        });
        candidatePayloads.push({
          payload: {tuId: numTu, type: mediaType, limit: 100},
          withReady: false,
        });
        candidatePayloads.push({
          payload: {tuId: numTu, type: mediaType, limit: 60},
          withReady: false,
        });
        candidatePayloads.push({
          payload: {tuId: numTu, type: mediaType},
          withReady: false,
        });
      } else {
        candidatePayloads.push({
          payload: {tuId: numTu, statuses: ['ready'], limit: 100},
          withReady: true,
        });
        candidatePayloads.push({
          payload: {tuId: numTu, limit: 100},
          withReady: false,
        });
        candidatePayloads.push({
          payload: {tuId: numTu},
          withReady: false,
        });
      }
    } else if (cursor) {
      candidatePayloads.push({
        payload: {
          tuId: numTu,
          ...(mediaType ? {type: mediaType} : {}),
          ...(useReadyFilter ? {statuses: ['ready']} : {}),
          limit: 100,
          cursor,
        },
        withReady: useReadyFilter,
      });
    } else if (useOffsetMode) {
      candidatePayloads.push({
        payload: {
          tuId: numTu,
          ...(mediaType ? {type: mediaType} : {}),
          ...(useReadyFilter ? {statuses: ['ready']} : {}),
          limit: 100,
          offset,
        },
        withReady: useReadyFilter,
      });
    } else {
      break;
    }

    let extracted: {items: Array<Record<string, unknown>>; nextCursor: string | null} = {
      items: [],
      nextCursor: null,
    };
    let pageSucceeded = false;
    for (const candidate of candidatePayloads) {
      try {
        const resp = await rpcCallOne<Record<string, unknown>>(
          sessionToken,
          'v1/media/list',
          candidate.payload
        );
        extracted = extractListItems(resp, MEDIA_LIST_KEYS);
        pageSucceeded = true;
        if (extracted.items.length > 0 || page > 0) {
          if (page === 0) useReadyFilter = candidate.withReady;
          break;
        }
      } catch {
        // try next payload shape
      }
    }

    if (!pageSucceeded || extracted.items.length === 0) {
      break;
    }

    let addedThisPage = 0;
    for (let i = 0; i < extracted.items.length; i++) {
      const mapped = mapRawMediaItem(
        extracted.items[i],
        tuId,
        mediaType ?? 'photo',
        collected.length + i,
        albumMap
      );
      const dedupeKey = `${mapped.profileId}_${mapped.type}_${mapped.id}`;
      if (!seenIds.has(dedupeKey)) {
        seenIds.add(dedupeKey);
        collected.push(mapped);
        addedThisPage += 1;
      }
    }

    if (addedThisPage === 0) {
      break;
    }

    if (extracted.nextCursor && !seenCursors.has(extracted.nextCursor)) {
      seenCursors.add(extracted.nextCursor);
      cursor = extracted.nextCursor;
      useOffsetMode = false;
    } else if (!cursor && extracted.items.length >= 25) {
      // Upstream returned a full page without nextCursor — probe offset once
      offset += extracted.items.length;
      useOffsetMode = true;
    } else {
      break;
    }
  }

  return collected;
}

async function fetchMediaAlbumsMap(
  sessionToken: string,
  tuId: string
): Promise<Map<string, string>> {
  const albumMap = new Map<string, string>();
  try {
    const resp = await rpcCallOne<Record<string, unknown>>(
      sessionToken,
      'v1/media/albums/list',
      {tuId: toNumericOrString(tuId)}
    );
    const extracted = extractListItems(resp, ['albums', 'items', 'list', 'data']);
    for (const alb of extracted.items) {
      const id = alb.id ?? alb.albumId;
      const name =
        (typeof alb.name === 'string' && alb.name.trim()) ||
        (typeof alb.title === 'string' && alb.title.trim()) ||
        '';
      if (id != null && name) {
        albumMap.set(String(id), name);
      }
    }
  } catch {
    // non-fatal if upstream albums endpoint is unavailable
  }
  return albumMap;
}

export async function fetchLiveMedia(
  sessionToken: string,
  tuId: string
): Promise<MediaAsset[]> {
  const albumMap = await fetchMediaAlbumsMap(sessionToken, tuId);
  const mediaTypes: Array<'photo' | 'video' | 'audio'> = ['photo', 'video', 'audio'];
  const perTypeResults = await Promise.all(
    mediaTypes.map((mediaType) =>
      fetchMediaPagesForType(sessionToken, tuId, mediaType, albumMap).catch(() => [] as MediaAsset[])
    )
  );

  let combined = perTypeResults.flat();
  if (combined.length === 0) {
    combined = await fetchMediaPagesForType(sessionToken, tuId, undefined, albumMap).catch(
      () => [] as MediaAsset[]
    );
  }

  const deduped = new Map<string, MediaAsset>();
  for (const asset of combined) {
    const key = `${asset.profileId}_${asset.type}_${asset.id}`;
    if (!deduped.has(key)) {
      deduped.set(key, asset);
    }
  }
  return Array.from(deduped.values());
}

export async function fetchAllLiveMedia(
  sessionToken: string,
  tuIds: string[]
): Promise<MediaAsset[]> {
  if (tuIds.length === 0) return [];
  const allAssets: MediaAsset[] = [];
  for (let i = 0; i < tuIds.length; i += 4) {
    const batch = tuIds.slice(i, i + 4);
    const results = await Promise.all(
      batch.map((tuId) => fetchLiveMedia(sessionToken, tuId).catch(() => [] as MediaAsset[]))
    );
    for (const list of results) {
      allAssets.push(...list);
    }
  }
  return allAssets;
}

export async function fetchLiveBalance(sessionToken: string): Promise<ShiftItem[]> {
  try {
    const summary = await rpcCallOne<Record<string, unknown>>(
      sessionToken,
      'v1/balance/summary',
      {}
    );
    const todayAmount = Number(summary.today ?? summary.day ?? summary.balance ?? 0) || 0;
    const monthAmount = Number(summary.month ?? summary.total ?? 0) || 0;
    return [
      {
        id: 'live-today',
        day: 'Current Shift',
        window: 'Active Session',
        cabinet: 'Helper App Live',
        status: 'Active',
        revenue: todayAmount,
      },
      {
        id: 'live-month',
        day: 'Monthly Total',
        window: 'Cycle to date',
        cabinet: 'Helper App Live',
        status: 'Completed',
        revenue: monthAmount,
      },
    ];
  } catch {
    return [];
  }
}

function toStringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const cleaned = value
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const label = obj.name ?? obj.label ?? obj.title ?? obj.value;
          return typeof label === 'string' ? label.trim() : '';
        }
        return String(item ?? '').trim();
      })
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const cleaned = value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  return undefined;
}

function readStr(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

function unwrapObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  for (const nestedKey of ['ru', 'profile', 'details', 'communication', 'item', 'user']) {
    const nested = obj[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return {...obj, ...(nested as Record<string, unknown>)};
    }
  }
  if (Array.isArray(obj.items) && obj.items[0] && typeof obj.items[0] === 'object') {
    return {...obj, ...(obj.items[0] as Record<string, unknown>)};
  }
  return obj;
}

export interface CommunicationInfoResult {
  chatLimitsLeft?: number;
  mailLimitsLeft?: number;
  isBookmarked?: boolean;
  isOnline?: boolean;
  isBlocked?: boolean;
  totalSpent?: number;
  note?: string;
}

export async function fetchCommunicationInfo(
  sessionToken: string,
  tuId: string,
  ruId: string
): Promise<CommunicationInfoResult | null> {
  const numTu = toNumericOrString(tuId);
  const numRu = toNumericOrString(ruId);
  const payloads: Array<Record<string, unknown>> = [
    {tuId: numTu, ruId: numRu},
    {tuId: numTu, ruId: numRu, channels: ['chat', 'mail']},
  ];

  for (const payload of payloads) {
    try {
      const rawResp = await rpcCallOne<Record<string, unknown>>(
        sessionToken,
        'v1/communication/get',
        payload
      );
      const unwrapped = unwrapObject(rawResp);
      const chatMeta = (unwrapped.chat as Record<string, unknown> | undefined) ?? {};
      const mailMeta = (unwrapped.mail as Record<string, unknown> | undefined) ?? {};
      const ruObj = (unwrapped.ru as Record<string, unknown> | undefined) ?? {};
      const dataObj = (rawResp.data as Record<string, unknown> | undefined) ?? {};
      const limits = extractCommunicationLimits([
        rawResp,
        dataObj,
        unwrapped,
        ruObj,
        chatMeta,
        mailMeta,
      ]);

      const isBookmarked = hasEntryFlag(unwrapped, ruObj, chatMeta, mailMeta, [
        'saved',
        'isSaved',
        'pinned',
        'isPinned',
        'starred',
        'bookmarked',
        'favorite',
      ]);
      const isBlocked = hasEntryFlag(unwrapped, ruObj, chatMeta, mailMeta, [
        'blocked',
        'isBlocked',
      ]);
      const onlineVal = unwrapped.isOnline ?? unwrapped.online ?? ruObj.online ?? ruObj.isOnline;
      const spentVal = Number(unwrapped.spent ?? ruObj.spent ?? 0);

      return {
        chatLimitsLeft: limits.chatLimitsLeft,
        mailLimitsLeft: limits.mailLimitsLeft,
        isBookmarked: isBookmarked || undefined,
        isOnline: typeof onlineVal === 'boolean' ? onlineVal : undefined,
        isBlocked: isBlocked || undefined,
        totalSpent: Number.isFinite(spentVal) && spentVal > 0 ? spentVal : undefined,
        note: typeof unwrapped.note === 'string' ? unwrapped.note : undefined,
      };
    } catch {
      // try next payload
    }
  }
  return null;
}

export async function hydrateCommunicationLimits(
  sessionToken: string,
  conversations: Conversation[],
  maxItems = 25
): Promise<Map<string, CommunicationInfoResult>> {
  const resultMap = new Map<string, CommunicationInfoResult>();
  const targets = conversations
    .filter((c) => c.mailLimitsLeft === undefined || c.chatLimitsLeft === undefined)
    .slice(0, maxItems);

  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    const results = await Promise.all(
      batch.map(async (conv) => {
        const tuId = conv.tuId || conv.profileId;
        const ruId = conv.ruId || conv.clientHandle.replace(/^id_/, '');
        if (!tuId || !ruId) return {id: conv.id, info: null};
        const info = await fetchCommunicationInfo(sessionToken, tuId, ruId).catch(() => null);
        return {id: conv.id, info};
      })
    );
    for (const r of results) {
      if (r.info) {
        resultMap.set(r.id, r.info);
      }
    }
  }
  return resultMap;
}

export async function fetchRuDetails(
  sessionToken: string,
  tuId: string,
  ruId: string,
  fallbackName = ''
): Promise<RuProfileDetails | null> {
  const numTu = toNumericOrString(tuId);
  const numRu = toNumericOrString(ruId);

  try {
    const [profileRes, detailsPrimary] = await Promise.all([
      rpcCallBatch<Record<string, unknown>>(sessionToken, 'v1/ru/profiles', [
        {tuId: numTu, ruId: numRu},
      ])
        .catch(() => [] as Array<Record<string, unknown>>)
        .then(async (res) => {
          if (res.length > 0 && Object.keys(res[0] ?? {}).length > 0) return res;
          return rpcCallBatch<Record<string, unknown>>(sessionToken, 'v1/ru/profiles', [
            {ruId: numRu},
          ]).catch(() => res);
        }),
      rpcCallOne<Record<string, unknown>>(sessionToken, 'v1/ru/details', {
        tuId: numTu,
        ruId: numRu,
      })
        .catch(() => ({} as Record<string, unknown>))
        .then(async (res) => {
          if (res && Object.keys(res).length > 0) return res;
          return rpcCallOne<Record<string, unknown>>(sessionToken, 'v1/ru/details', {
            ruId: numRu,
          }).catch(() => res);
        }),
    ]);

    const prof = unwrapObject(profileRes[0] ?? {});
    const details = unwrapObject(detailsPrimary ?? {});
    const merged: Record<string, unknown> = {...prof, ...details};
    const preferences =
      (details.preferences as Record<string, unknown> | undefined) ??
      (prof.preferences as Record<string, unknown> | undefined) ??
      (details.lookingFor as Record<string, unknown> | undefined) ??
      {};

    const name =
      readStr(prof, 'name', 'firstName', 'displayName', 'username') ||
      readStr(details, 'name', 'firstName', 'displayName', 'username') ||
      fallbackName ||
      `User #${ruId}`;

    const ageVal = Number(prof.age ?? details.age ?? 0);
    const ageFrom = preferences.ageFrom != null ? String(preferences.ageFrom) : '';
    const ageTo = preferences.ageTo != null ? String(preferences.ageTo) : '';

    const avatarUrl = readStr(merged, 'avatarUrl', 'avatar', 'photo', 'photoUrl', 'mainPhoto');
    const rawGallery = merged.photos ?? merged.gallery ?? merged.images ?? merged.avatars;
    const galleryUrls: string[] = [];
    if (avatarUrl) galleryUrls.push(avatarUrl);
    if (Array.isArray(rawGallery)) {
      for (const item of rawGallery) {
        let candidate = '';
        if (typeof item === 'string') {
          candidate = item.trim();
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const u = obj.url ?? obj.photoUrl ?? obj.src ?? obj.previewUrl;
          if (typeof u === 'string') candidate = u.trim();
        }
        if (candidate && !galleryUrls.includes(candidate)) {
          galleryUrls.push(candidate);
        }
      }
    }

    return {
      ruId,
      name,
      age: ageVal > 0 ? ageVal : undefined,
      avatarUrl,
      online:
        typeof merged.online === 'boolean'
          ? merged.online
          : typeof merged.isOnline === 'boolean'
          ? merged.isOnline
          : undefined,
      lastSeenText: readStr(merged, 'lastSeen', 'lastSeenAt', 'lastOnlineAt'),
      country: readStr(prof, 'country', 'countryName') || readStr(details, 'country', 'countryName'),
      city: readStr(prof, 'city', 'cityName', 'location') || readStr(details, 'city', 'cityName', 'location'),
      maritalStatus: readStr(merged, 'maritalStatus', 'relationshipStatus', 'status'),
      birthDate: readStr(merged, 'birthDate', 'birthday', 'dob'),
      occupation: readStr(merged, 'occupation', 'job', 'profession', 'work'),
      education: readStr(merged, 'education', 'degree'),
      languages: toStringList(merged.languages ?? merged.language),
      height: merged.height != null && String(merged.height).trim() ? String(merged.height).trim() : undefined,
      weight: merged.weight != null && String(merged.weight).trim() ? String(merged.weight).trim() : undefined,
      eyeColor: readStr(merged, 'eyeColor', 'eyes'),
      hairColor: readStr(merged, 'hairColor', 'hair'),
      zodiac: readStr(merged, 'zodiac', 'zodiacSign'),
      children:
        typeof merged.children === 'string'
          ? merged.children
          : typeof merged.children === 'number'
          ? String(merged.children)
          : undefined,
      smoking: readStr(merged, 'smoking'),
      drinking: readStr(merged, 'drinking'),
      hobbies: toStringList(merged.hobbies ?? merged.interests ?? merged.likes),
      movieGenres: toStringList(merged.movieGenres ?? merged.movies),
      musicGenres: toStringList(merged.musicGenres ?? merged.music),
      goals: toStringList(merged.goals ?? merged.purpose ?? merged.lookingForGoals),
      about: readStr(merged, 'about', 'bio', 'description', 'selfDescription', 'aboutMe'),
      lookingForAge:
        ageFrom || ageTo
          ? `${ageFrom || '?'} - ${ageTo || '?'}`
          : readStr(preferences, 'age', 'ageRange'),
      lookingForPersonality: toStringList(
        preferences.personalityType ?? preferences.personality ?? preferences.traits
      ),
      lookingForGender: readStr(preferences, 'gender', 'sex'),
      platform: readStr(merged, 'platform', 'site', 'website', 'source', 'datingSite') || 'TalkyTimes',
      mood: readStr(merged, 'mood', 'moodText', 'currentMood', 'statusText'),
      galleryUrls: galleryUrls.length > 0 ? galleryUrls : undefined,
    };
  } catch {
    return null;
  }
}

export interface GeminiApiStatus {
  ok: boolean;
  configured: boolean;
  model: string;
  fallbackModel: string;
  checkedAt: string;
}

export async function fetchGeminiApiStatus(): Promise<GeminiApiStatus> {
  const res = await fetch('/api/ai/status');
  if (!res.ok) {
    throw new Error('Unable to check Gemini API status.');
  }
  return (await res.json()) as GeminiApiStatus;
}

export async function generateAiCopy(
  params: {
    preset: AiPresetType;
    subCategory?: string;
    targetGift?: string;
    accountId?: string;
    chatMode?: string;
    clientName: string;
    profileSummary: string;
    personaSummary?: string;
    lastConversation: string;
    extraNote?: string;
    useAsianAbbr?: boolean;
    humanStyle?: boolean;
    clientStatus?: 'online' | 'offline';
    charLimit?: number;
    isNewLimit?: boolean;
    profileMode?: ProfileMode;
    singleReply?: boolean;
    avoidPhrases?: string[];
  },
  sessionToken?: string | null
): Promise<string> {
  const resp = await postJson<{text?: string}>('/api/ai/generate', params, sessionToken);
  return resp.text ?? '';
}

export async function summarizeFollowUpReport(
  items: Array<{
    id: string;
    clientName: string;
    category: 'OLD' | 'NEW';
    tuName: string;
    messagesText: string;
  }>,
  sessionToken?: string | null
): Promise<Record<string, string>> {
  const resp = await postJson<{summaries?: Record<string, string>}>(
    '/api/ai/summarize-report',
    {items},
    sessionToken
  );
  return resp.summaries ?? {};
}

export interface GeneratedMailResult {
  subject: string;
  topic: string;
  body: string;
  chatNotice: string;
  sentenceCount: number;
}

export async function fetchMailAndChatHistory(
  sessionToken: string,
  tuId: string,
  ruId: string
): Promise<{mailMessages: ChatMessage[]; chatMessages: ChatMessage[]}> {
  const [mailMessages, chatMessages] = await Promise.all([
    fetchLiveMessages(sessionToken, tuId, ruId, 'mail').catch(() => [] as ChatMessage[]),
    fetchLiveMessages(sessionToken, tuId, ruId, 'chat').catch(() => [] as ChatMessage[]),
  ]);
  return {mailMessages, chatMessages};
}

export async function generateHighQualityMail(
  params: {
    clientName: string;
    tuName: string;
    personaSummary?: string;
    profileSummary: string;
    lastConversation: string;
    mailConversation?: string;
    contextSource?: 'both' | 'mail' | 'chat';
    mailMode?: 'first' | 'followup';
    photoCount?: number;
    videoCount?: number;
    mediaTitles: string[];
    extraNote?: string;
    useAsianAbbr?: boolean;
  },
  sessionToken?: string | null
): Promise<GeneratedMailResult> {
  return postJson<GeneratedMailResult>('/api/ai/generate-mail', params, sessionToken);
}

export async function fetchSearchProfiles(
  sessionToken: string,
  tuId: string,
  options: {
    onlineOnly?: boolean;
    ageFrom?: number;
    ageTo?: number;
    query?: string;
    existingConversations?: Conversation[];
  } = {}
): Promise<SearchProfileCandidate[]> {
  const numTu = toNumericOrString(tuId);
  const onlineOnly = options.onlineOnly ?? true;
  const ageFrom = options.ageFrom && options.ageFrom >= 18 ? options.ageFrom : undefined;
  const ageTo = options.ageTo && options.ageTo >= 18 ? options.ageTo : undefined;
  const query = options.query?.trim() || undefined;

  const rawEntries: Array<Record<string, unknown>> = [];
  const seenRuIds = new Set<string>();

  const pushEntry = (item: Record<string, unknown>) => {
    const ruObj =
      item.ru && typeof item.ru === 'object' && !Array.isArray(item.ru)
        ? (item.ru as Record<string, unknown>)
        : {};
    const rawRuId =
      item.ruId ??
      item.userId ??
      item.clientId ??
      item.idProfile ??
      ruObj.ruId ??
      ruObj.id ??
      item.id;
    if (rawRuId == null) return;
    const ruIdStr = String(rawRuId).trim();
    if (!ruIdStr || seenRuIds.has(ruIdStr)) return;
    seenRuIds.add(ruIdStr);
    rawEntries.push({...ruObj, ...item, __resolvedRuId: ruIdStr});
  };

  // 1. Probe dedicated search / online endpoints supported by helper-app v3 search
  const searchOps: Array<{op: string; payloads: Array<Record<string, unknown>>}> = [
    {
      op: 'v1/ru/search',
      payloads: [
        {
          tuId: numTu,
          ...(onlineOnly ? {isOnline: true, online: true} : {}),
          ...(ageFrom ? {ageFrom} : {}),
          ...(ageTo ? {ageTo} : {}),
          ...(query ? {query, search: query} : {}),
          limit: 40,
        },
        {tuId: numTu, limit: 40},
      ],
    },
    {
      op: 'v1/search/profiles',
      payloads: [
        {
          tuId: numTu,
          ...(onlineOnly ? {onlineOnly: true, online: true} : {}),
          ...(ageFrom ? {ageFrom} : {}),
          ...(ageTo ? {ageTo} : {}),
          ...(query ? {query} : {}),
          limit: 40,
        },
      ],
    },
    {
      op: 'v1/search/ru',
      payloads: [{tuId: numTu, ...(onlineOnly ? {online: true} : {}), limit: 40}],
    },
    {
      op: 'v1/ru/online',
      payloads: [{tuId: numTu, limit: 40}],
    },
  ];

  for (const candidate of searchOps) {
    let found = false;
    for (const payload of candidate.payloads) {
      try {
        const resp = await rpcCallOne<Record<string, unknown>>(
          sessionToken,
          candidate.op,
          payload
        );
        const extracted = extractListItems(resp, [
          'items',
          'profiles',
          'users',
          'rus',
          'results',
          'list',
          'rows',
          'data',
        ]);
        if (extracted.items.length > 0) {
          extracted.items.forEach(pushEntry);
          found = true;
          break;
        }
      } catch {
        // upstream may expose a different search RPC slug
      }
    }
    if (found) break;
  }

  // 2. Supplement from online / recent / new-limit communication lists
  const listPayloads: Array<Record<string, unknown>> = [
    {tuId: numTu, filter: 'ru24', channels: ['chat'], limit: 40},
    {tuId: numTu, filter: 'newLimits', channels: ['chat'], limit: 40},
    {tuId: numTu, filter: 'all', channels: ['chat'], limit: 40},
  ];
  for (const payload of listPayloads) {
    try {
      const page = await queryCommunicationList(sessionToken, payload);
      page.items.forEach(pushEntry);
    } catch {
      // non-fatal
    }
  }

  // 3. Batch-fetch missing basic RU profile fields
  const pairs = rawEntries.slice(0, 40).map((e) => ({
    tuId: numTu,
    ruId: toNumericOrString(String(e.__resolvedRuId)),
  }));
  const profileMap = await fetchRuProfileMap(sessionToken, pairs);

  const existingByRu = new Map<string, Conversation>();
  for (const conv of options.existingConversations ?? []) {
    const convTu = conv.tuId || conv.profileId;
    const convRu = conv.ruId || conv.clientHandle.replace(/^id_/, '');
    if (convTu === tuId && convRu) {
      if (!existingByRu.has(convRu) || conv.channel !== 'mail') {
        existingByRu.set(convRu, conv);
      }
    }
  }

  const baseCandidates: SearchProfileCandidate[] = rawEntries.map((entry) => {
    const ruId = String(entry.__resolvedRuId);
    const ruInfo = profileMap.get(ruId) ?? {};
    const merged: Record<string, unknown> = {...ruInfo, ...entry};
    const existing = existingByRu.get(ruId);

    const name =
      readStr(merged, 'name', 'firstName', 'displayName', 'username') ||
      existing?.clientName ||
      `User #${ruId}`;
    const rawAge = Number(merged.age ?? existing?.profileDetails?.age ?? 0);
    const age = Number.isFinite(rawAge) && rawAge >= 18 && rawAge <= 99 ? Math.round(rawAge) : undefined;
    const avatarUrl =
      readStr(merged, 'avatarUrl', 'avatar', 'photo', 'photoUrl', 'mainPhoto') ||
      existing?.clientAvatar;
    const city =
      readStr(merged, 'city', 'cityName', 'location') || existing?.profileDetails?.city;
    const country =
      readStr(merged, 'country', 'countryName') || existing?.profileDetails?.country;
    const about =
      readStr(merged, 'about', 'bio', 'description', 'selfDescription', 'aboutMe') ||
      existing?.profileDetails?.about;
    const occupation =
      readStr(merged, 'occupation', 'job', 'profession', 'work') ||
      existing?.profileDetails?.occupation;
    const hobbies =
      toStringList(merged.hobbies ?? merged.interests ?? merged.likes) ??
      existing?.profileDetails?.hobbies;
    const goals =
      toStringList(merged.goals ?? merged.purpose ?? merged.lookingForGoals) ??
      existing?.profileDetails?.goals;
    const isOnline =
      typeof merged.online === 'boolean'
        ? merged.online
        : typeof merged.isOnline === 'boolean'
        ? merged.isOnline
        : Boolean(existing?.isOnline);
    const limits = extractCommunicationLimits([entry, ruInfo]);

    return {
      id: `search_${tuId}_${ruId}`,
      tuId,
      ruId,
      name,
      age,
      avatarUrl,
      city,
      country,
      about,
      occupation,
      hobbies,
      goals,
      platform: readStr(merged, 'platform', 'site', 'datingSite') || existing?.profileDetails?.platform || 'TalkyTimes',
      isOnline,
      lastSeenText: readStr(merged, 'lastSeen', 'lastSeenAt', 'lastOnlineAt'),
      chatLimitsLeft: limits.chatLimitsLeft ?? existing?.chatLimitsLeft,
      hasExistingChat: Boolean(existing && existing.messages.length > 0),
      existingConversationId: existing?.id,
    };
  });

  // Include matching existing conversations not already returned by search endpoints
  for (const conv of existingByRu.values()) {
    const ruId = conv.ruId || conv.clientHandle.replace(/^id_/, '');
    if (!ruId || seenRuIds.has(ruId)) continue;
    seenRuIds.add(ruId);
    baseCandidates.push({
      id: `search_${tuId}_${ruId}`,
      tuId,
      ruId,
      name: conv.clientName,
      age: conv.profileDetails?.age,
      avatarUrl: conv.clientAvatar,
      city: conv.profileDetails?.city,
      country: conv.profileDetails?.country,
      about: conv.profileDetails?.about,
      occupation: conv.profileDetails?.occupation,
      hobbies: conv.profileDetails?.hobbies,
      goals: conv.profileDetails?.goals,
      platform: conv.profileDetails?.platform || 'TalkyTimes',
      isOnline: conv.isOnline,
      lastSeenText: conv.profileDetails?.lastSeenText,
      chatLimitsLeft: conv.chatLimitsLeft,
      hasExistingChat: conv.messages.length > 0,
      existingConversationId: conv.id,
    });
  }

  // Hydrate missing rich profile details for top online/matching candidates
  const needsDetails = baseCandidates
    .filter((c) => (!onlineOnly || c.isOnline) && (!c.about || !c.hobbies?.length))
    .slice(0, 12);

  if (needsDetails.length > 0) {
    const hydrated = await Promise.all(
      needsDetails.map(async (c) => {
        const det = await fetchRuDetails(sessionToken, tuId, c.ruId, c.name).catch(() => null);
        return {ruId: c.ruId, det};
      })
    );
    const detMap = new Map(hydrated.filter((h) => h.det).map((h) => [h.ruId, h.det!]));
    for (const c of baseCandidates) {
      const det = detMap.get(c.ruId);
      if (!det) continue;
      c.name = det.name || c.name;
      c.age = det.age ?? c.age;
      c.avatarUrl = det.avatarUrl ?? c.avatarUrl;
      c.city = det.city ?? c.city;
      c.country = det.country ?? c.country;
      c.about = det.about ?? c.about;
      c.occupation = det.occupation ?? c.occupation;
      c.hobbies = det.hobbies ?? c.hobbies;
      c.goals = det.goals ?? c.goals;
      if (typeof det.online === 'boolean') c.isOnline = det.online;
      c.lastSeenText = det.lastSeenText ?? c.lastSeenText;
    }
  }

  return baseCandidates
    .filter((c) => {
      if (onlineOnly && !c.isOnline) return false;
      if (ageFrom && c.age && c.age < ageFrom) return false;
      if (ageTo && c.age && c.age > ageTo) return false;
      if (query) {
        const q = query.toLowerCase();
        const hay = [
          c.name,
          c.ruId,
          c.city,
          c.country,
          c.about,
          c.occupation,
          ...(c.hobbies ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      return (a.hasExistingChat ? 1 : 0) - (b.hasExistingChat ? 1 : 0);
    });
}

export async function sendChatRequest(
  sessionToken: string,
  tuId: string,
  ruId: string,
  text: string
): Promise<string | null> {
  const numTu = toNumericOrString(tuId);
  const numRu = toNumericOrString(ruId);

  const requestEndpoints: Array<{op: string; payload: Record<string, unknown>}> = [
    {op: 'v1/chat/request', payload: {tuId: numTu, ruId: numRu, text}},
    {op: 'v1/chat-request/send', payload: {tuId: numTu, ruId: numRu, text}},
  ];

  for (const req of requestEndpoints) {
    try {
      const resp = await rpcCallOne<{id?: string | number | null}>(
        sessionToken,
        req.op,
        req.payload
      );
      return resp.id != null ? String(resp.id) : `req-${Date.now()}`;
    } catch {
      // fall back to direct v1/chat/send
    }
  }

  return sendLiveMessage(sessionToken, tuId, ruId, text, 'chat');
}

function isPlaceholderPreviewText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return !lower || lower === 'open chat history' || lower === 'open mail history';
}

export async function fetchTuTalkedToHistory(
  sessionToken: string,
  tuIds: string[],
  existingConversations: Conversation[] = [],
  options?: {maxPages?: number; maxHydrate?: number}
): Promise<Conversation[]> {
  const maxPages = options?.maxPages ?? 4;
  const maxHydrate = options?.maxHydrate ?? 75;

  // Query all talked-to filter views + paginated dialog list in parallel
  const [tuHistoryList, manuallySentList, unansweredList, newLimitsList, firstPage] =
    await Promise.all([
      fetchFilteredDialogs(sessionToken, tuIds, 'tu_history').catch(() => [] as Conversation[]),
      fetchFilteredDialogs(sessionToken, tuIds, 'manually_sent').catch(() => [] as Conversation[]),
      fetchFilteredDialogs(sessionToken, tuIds, 'unanswered').catch(() => [] as Conversation[]),
      fetchFilteredDialogs(sessionToken, tuIds, 'new_limits').catch(() => [] as Conversation[]),
      fetchLiveInbox(sessionToken, tuIds).catch(() => ({
        conversations: [] as Conversation[],
        nextCursor: null as string | null,
        listError: null,
      })),
    ]);

  const pagedConvs: Conversation[] = [...firstPage.conversations];
  let cursor = firstPage.nextCursor;
  for (let pageIdx = 1; pageIdx < maxPages && cursor; pageIdx++) {
    const nextPage = await fetchLiveInbox(sessionToken, tuIds, cursor).catch(() => ({
      conversations: [] as Conversation[],
      nextCursor: null as string | null,
      listError: null,
    }));
    if (nextPage.conversations.length === 0) break;
    pagedConvs.push(...nextPage.conversations);
    if (!nextPage.nextCursor || nextPage.nextCursor === cursor) break;
    cursor = nextPage.nextCursor;
  }

  const byId = new Map<string, Conversation>();
  const mergeConv = (incoming: Conversation) => {
    const prev = byId.get(incoming.id);
    if (!prev) {
      byId.set(incoming.id, incoming);
      return;
    }
    const prevHasRichMsgs =
      prev.messages.length > 1 ||
      (prev.messages.length === 1 && !isPlaceholderPreviewText(prev.messages[0].text));
    const incHasRichMsgs =
      incoming.messages.length > 1 ||
      (incoming.messages.length === 1 && !isPlaceholderPreviewText(incoming.messages[0].text));

    byId.set(incoming.id, {
      ...prev,
      ...incoming,
      clientAvatar: incoming.clientAvatar || prev.clientAvatar,
      chatLimitsLeft: incoming.chatLimitsLeft ?? prev.chatLimitsLeft,
      mailLimitsLeft: incoming.mailLimitsLeft ?? prev.mailLimitsLeft,
      isNewLimit: Boolean(prev.isNewLimit || incoming.isNewLimit),
      isVip: Boolean(prev.isVip || incoming.isVip),
      isPremium: Boolean(prev.isPremium || incoming.isPremium),
      isBookmarked: Boolean(prev.isBookmarked || incoming.isBookmarked),
      isGiftEligible: Boolean(prev.isGiftEligible || incoming.isGiftEligible),
      isUnanswered: Boolean(prev.isUnanswered || incoming.isUnanswered),
      isTuHistory: Boolean(prev.isTuHistory || incoming.isTuHistory),
      isRu24: Boolean(prev.isRu24 || incoming.isRu24),
      isManuallySent: Boolean(prev.isManuallySent || incoming.isManuallySent),
      isBlocked: Boolean(prev.isBlocked || incoming.isBlocked),
      totalSpent: Math.max(prev.totalSpent || 0, incoming.totalSpent || 0),
      lastMessageAtMs: Math.max(prev.lastMessageAtMs || 0, incoming.lastMessageAtMs || 0) || undefined,
      messages:
        incHasRichMsgs && incoming.messages.length >= prev.messages.length
          ? incoming.messages
          : prevHasRichMsgs
          ? prev.messages
          : incoming.messages,
    });
  };

  existingConversations.forEach(mergeConv);
  tuHistoryList.forEach(mergeConv);
  manuallySentList.forEach(mergeConv);
  unansweredList.forEach(mergeConv);
  newLimitsList.forEach(mergeConv);
  pagedConvs.forEach(mergeConv);

  const candidates = Array.from(byId.values())
    .filter((c) => c.channel !== 'mail')
    .sort((a, b) => (b.lastMessageAtMs ?? 0) - (a.lastMessageAtMs ?? 0));

  const toHydrate = candidates
    .filter(
      (c) =>
        c.messages.length <= 1 ||
        isPlaceholderPreviewText(c.messages[0]?.text ?? '') ||
        c.messages.every((m) => !m.timestampMs)
    )
    .slice(0, maxHydrate);

  const hydratedMsgs = new Map<string, ChatMessage[]>();
  for (let i = 0; i < toHydrate.length; i += 6) {
    const batch = toHydrate.slice(i, i + 6);
    const results = await Promise.all(
      batch.map(async (conv) => {
        const tuId = conv.tuId || conv.profileId;
        const ruId = conv.ruId || conv.clientHandle.replace(/^id_/, '');
        if (!tuId || !ruId) return {id: conv.id, msgs: conv.messages};
        const msgs = await fetchLiveMessages(sessionToken, tuId, ruId, 'chat').catch(
          () => conv.messages
        );
        return {id: conv.id, msgs: msgs.length > 0 ? msgs : conv.messages};
      })
    );
    for (const item of results) {
      hydratedMsgs.set(item.id, item.msgs);
    }
  }

  return candidates.map((conv) => {
    const msgs = hydratedMsgs.get(conv.id) ?? conv.messages;
    const lastReal = [...msgs].reverse().find((m) => !isPlaceholderPreviewText(m.text));
    const latestMs =
      lastReal?.timestampMs ??
      msgs.reduce((max, m) => Math.max(max, m.timestampMs ?? 0), 0) ??
      conv.lastMessageAtMs;
    return {
      ...conv,
      messages: msgs,
      lastMessageAtMs: latestMs || conv.lastMessageAtMs,
      lastMessageTime: lastReal?.timestamp || conv.lastMessageTime,
    };
  });
}




