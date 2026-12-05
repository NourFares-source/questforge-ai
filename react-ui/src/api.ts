import type {
  AgeGroup,
  ClockState,
  DailyQuestItem,
  LeaderboardEntry,
  PlayerUser,
  QuestStatus,
  SubmitResponse,
  UsageLogEntry,
  UsageSummary,
} from "./types";

const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, "") ||
  "http://127.0.0.1:8080/api";

const DEMO_STORAGE_KEY = "questforge_static_demo_v1";

interface StaticDemoStore {
  users: Array<PlayerUser & { password: string }>;
  dailyQuestsByKey: Record<string, DailyQuestItem[]>;
  seenHashes: string[];
  usageLogs: UsageLogEntry[];
  nextUserId: number;
  nextDqId: number;
  nextSubId: number;
  nextLogId: number;
}

const SEED_CATALOG: Array<{
  quest_id: number;
  title: string;
  description: string;
  category: string;
  points: number;
  verification_prompt: string;
}> = [
  {
    quest_id: 1,
    title: "Draw a Whiskered Cat",
    description:
      "Grab paper and pencils or crayons and draw a cat with whiskers, pointy ears, and a tail. Snap a fresh photo of your drawing.",
    category: "drawing",
    points: 60,
    verification_prompt: "Hand-drawn or physical cat illustration with recognizable cat features.",
  },
  {
    quest_id: 2,
    title: "Tidy Desk & Bookshelf",
    description:
      "Pick up stray items, align your books neatly, and clear clutter on your desk or study table. Take a photo of the finished tidy spot.",
    category: "tidy",
    points: 70,
    verification_prompt: "Neat, organized desk, table, or bookshelf with items arranged cleanly.",
  },
  {
    quest_id: 3,
    title: "Paper Airplane Hangar",
    description:
      "Fold a paper airplane using real paper and place it on the floor or table after a test flight. Take a photo of your plane.",
    category: "creative",
    points: 50,
    verification_prompt: "Folded paper airplane in a real physical room or floor/table setting.",
  },
  {
    quest_id: 4,
    title: "Leaf & Nature Discovery",
    description:
      "Step outside (balcony, yard, or park) and find two different leaves or natural items. Lay them out on a real surface and take a photo.",
    category: "nature",
    points: 55,
    verification_prompt: "Real physical leaves or natural outdoor items on a real surface.",
  },
  {
    quest_id: 5,
    title: "Reading Corner Setup",
    description:
      "Pick a physical book you are reading today, place a bookmark or notepad beside it, and take a photo of your reading spot.",
    category: "reading",
    points: 50,
    verification_prompt: "Physical book and reading setup in a real environment.",
  },
  {
    quest_id: 6,
    title: "Origami & Craft Creation",
    description:
      "Make a simple paper boat, fortune teller, or paper craft and take a fresh photo of what you built.",
    category: "creative",
    points: 65,
    verification_prompt: "Physical paper craft or handmade creation in a real setting.",
  },
];

function createInitialDemoStore(): StaticDemoStore {
  const today = new Date().toISOString().slice(0, 10);
  return {
    users: [
      {
        id: 1,
        username: "leo_explorer",
        password: "QuestPass123!",
        display_name: "Leo",
        age_group: "9-11",
        avatar_emoji: "🦁",
        total_score: 1420,
        current_streak: 14,
        longest_streak: 18,
        last_completed_date: today,
        streak_active_today: true,
      },
      {
        id: 2,
        username: "maya_sketch",
        password: "QuestPass123!",
        display_name: "Maya",
        age_group: "9-11",
        avatar_emoji: "🎨",
        total_score: 1290,
        current_streak: 11,
        longest_streak: 14,
        last_completed_date: today,
        streak_active_today: true,
      },
      {
        id: 3,
        username: "ziad_builder",
        password: "QuestPass123!",
        display_name: "Ziad",
        age_group: "12-14",
        avatar_emoji: "🚀",
        total_score: 1150,
        current_streak: 9,
        longest_streak: 12,
        last_completed_date: today,
        streak_active_today: true,
      },
      {
        id: 4,
        username: "lina_botanist",
        password: "QuestPass123!",
        display_name: "Lina",
        age_group: "6-8",
        avatar_emoji: "🌿",
        total_score: 980,
        current_streak: 7,
        longest_streak: 9,
        last_completed_date: today,
        streak_active_today: true,
      },
    ],
    dailyQuestsByKey: {},
    seenHashes: [],
    usageLogs: [],
    nextUserId: 5,
    nextDqId: 100,
    nextSubId: 200,
    nextLogId: 300,
  };
}

function loadDemoStore(): StaticDemoStore {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as StaticDemoStore;
    }
  } catch {
    // ignore storage errors
  }
  const initial = createInitialDemoStore();
  saveDemoStore(initial);
  return initial;
}

function saveDemoStore(store: StaticDemoStore): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

async function parseApiJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    const plain = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    throw new Error(plain || `Invalid JSON response (HTTP ${res.status})`);
  }
}

function computeClientClock(demoTime: string | null): ClockState {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const hhNow = String(now.getHours()).padStart(2, "0");
  const mmNow = String(now.getMinutes()).padStart(2, "0");
  const applied = Boolean(demoTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(demoTime));
  const time = applied && demoTime ? demoTime : `${hhNow}:${mmNow}`;
  const [hh, mm] = time.split(":").map(Number);
  const minutes = (hh ?? 0) * 60 + (mm ?? 0);
  return {
    date,
    time,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Local",
    minutes_since_midnight: minutes,
    is_within_curfew: minutes >= 420 && minutes <= 1080,
    demo_time_applied: applied,
    curfew_window: "07:00 - 18:00",
  };
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function buildHeaders(demoTime: string | null): Record<string, string> {
  const h: Record<string, string> = {};
  if (demoTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(demoTime)) {
    h["X-Demo-Time"] = demoTime;
  }
  return h;
}

export async function authenticatePlayer(params: {
  action: "login" | "register";
  username: string;
  password: string;
  display_name?: string;
  age_group?: AgeGroup;
  avatar_emoji?: string;
  demoTime: string | null;
}): Promise<{ user: PlayerUser; clock: ClockState; fallbackMode: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/auth.php`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildHeaders(params.demoTime),
      },
      body: JSON.stringify(params),
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || "Authentication failed"));
    }
    return {
      user: data.user as PlayerUser,
      clock: data.clock as ClockState,
      fallbackMode: false,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes("Failed to fetch")) {
      throw err;
    }
    const store = loadDemoStore();
    const clock = computeClientClock(params.demoTime);
    const uname = params.username.trim().toLowerCase();

    if (params.action === "register") {
      if (store.users.some((u) => u.username === uname)) {
        throw new Error("Username already exists in demo store.");
      }
      const newUser: PlayerUser & { password: string } = {
        id: store.nextUserId++,
        username: uname,
        password: params.password,
        display_name: (params.display_name || uname).trim(),
        age_group: params.age_group || "9-11",
        avatar_emoji: params.avatar_emoji || "🦊",
        total_score: 0,
        current_streak: 0,
        longest_streak: 0,
        last_completed_date: null,
        streak_active_today: false,
      };
      store.users.push(newUser);
      saveDemoStore(store);
      const { password: _p, ...clean } = newUser;
      return { user: clean, clock, fallbackMode: true };
    }

    const found = store.users.find((u) => u.username === uname && u.password === params.password);
    if (!found) {
      throw new Error(
        "Invalid username or password (try leo_explorer / QuestPass123! or create a new account)."
      );
    }
    const { password: _p, ...clean } = found;
    return { user: clean, clock, fallbackMode: true };
  }
}

export async function fetchDailyQuests(
  userId: number,
  demoTime: string | null
): Promise<{
  user: PlayerUser;
  clock: ClockState;
  quests: DailyQuestItem[];
  curfew_locked: boolean;
  fallbackMode: boolean;
}> {
  try {
    const q = new URLSearchParams({ user_id: String(userId) });
    if (demoTime) q.set("demo_time", demoTime);

    const res = await fetch(`${API_BASE}/quests.php?${q.toString()}`, {
      headers: buildHeaders(demoTime),
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || "Failed to load quests"));
    }
    return {
      user: data.user as PlayerUser,
      clock: data.clock as ClockState,
      quests: (data.quests as DailyQuestItem[]) || [],
      curfew_locked: Boolean(data.curfew_locked),
      fallbackMode: false,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes("Failed to fetch")) {
      throw err;
    }
    const store = loadDemoStore();
    const clock = computeClientClock(demoTime);
    const userRow = store.users.find((u) => u.id === userId) || store.users[0]!;
    const { password: _p, ...user } = userRow;

    if (!clock.is_within_curfew) {
      return { user, clock, quests: [], curfew_locked: true, fallbackMode: true };
    }

    const key = `${user.id}_${clock.date}`;
    if (!store.dailyQuestsByKey[key]) {
      const picks = SEED_CATALOG.slice(0, 2);
      store.dailyQuestsByKey[key] = picks.map((item, idx) => ({
        daily_quest_id: store.nextDqId++,
        slot_number: idx + 1,
        status: "assigned" as QuestStatus,
        attempts_used: 0,
        attempts_remaining: 2,
        points_awarded: 0,
        quest_id: item.quest_id,
        title: item.title,
        description: item.description,
        category: item.category,
        points: item.points,
        verification_prompt: item.verification_prompt,
        last_submission: null,
      }));
      saveDemoStore(store);
    }

    return {
      user,
      clock,
      quests: store.dailyQuestsByKey[key]!,
      curfew_locked: false,
      fallbackMode: true,
    };
  }
}

export async function acceptDailyQuest(
  userId: number,
  dailyQuestId: number,
  demoTime: string | null
): Promise<{ fallbackMode: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/quests.php`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildHeaders(demoTime),
      },
      body: JSON.stringify({
        action: "accept",
        user_id: userId,
        daily_quest_id: dailyQuestId,
        demo_time: demoTime || undefined,
      }),
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || "Could not accept quest"));
    }
    return { fallbackMode: false };
  } catch (err) {
    if (err instanceof Error && !err.message.includes("Failed to fetch")) {
      throw err;
    }
    const store = loadDemoStore();
    const clock = computeClientClock(demoTime);
    const list = store.dailyQuestsByKey[`${userId}_${clock.date}`] || [];
    const target = list.find((q) => q.daily_quest_id === dailyQuestId);
    if (target && target.status === "assigned") {
      target.status = "accepted";
      saveDemoStore(store);
    }
    return { fallbackMode: true };
  }
}

export async function submitQuestPhoto(params: {
  userId: number;
  dailyQuestId: number;
  file: File;
  demoTime: string | null;
}): Promise<{ result: SubmitResponse; fallbackMode: boolean }> {
  try {
    const form = new FormData();
    form.append("user_id", String(params.userId));
    form.append("daily_quest_id", String(params.dailyQuestId));
    form.append("photo", params.file);
    if (params.demoTime) {
      form.append("demo_time", params.demoTime);
    }

    const res = await fetch(`${API_BASE}/submit.php`, {
      method: "POST",
      headers: buildHeaders(params.demoTime),
      body: form,
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || "Photo verification failed"));
    }
    return { result: data as unknown as SubmitResponse, fallbackMode: false };
  } catch (err) {
    if (err instanceof Error && !err.message.includes("Failed to fetch")) {
      throw err;
    }

    const store = loadDemoStore();
    const clock = computeClientClock(params.demoTime);
    const bytes = await params.file.arrayBuffer();
    const hash = await sha256Hex(bytes);
    const isDup = store.seenHashes.includes(hash);
    if (!isDup) {
      store.seenHashes.push(hash);
    }

    const list = store.dailyQuestsByKey[`${params.userId}_${clock.date}`] || [];
    const quest = list.find((q) => q.daily_quest_id === params.dailyQuestId);
    const userRow = store.users.find((u) => u.id === params.userId) || store.users[0]!;

    const nextAttempt = (quest?.attempts_used ?? 0) + 1;
    const passed = !isDup && params.file.size > 500;
    const newStatus: QuestStatus = passed
      ? "passed"
      : nextAttempt === 1
      ? "retry_pending"
      : "failed_final";

    const ptsAwarded = passed ? (quest?.points ?? 50) : 0;
    if (passed) {
      userRow.total_score += ptsAwarded;
      userRow.current_streak = Math.max(
        1,
        userRow.current_streak + (userRow.streak_active_today ? 0 : 1)
      );
      userRow.longest_streak = Math.max(userRow.longest_streak, userRow.current_streak);
      userRow.last_completed_date = clock.date;
      userRow.streak_active_today = true;
    }

    const feedbackReason = isDup
      ? "Duplicate photo detected (SHA-256 hash already used). Upload a fresh photo!"
      : passed
      ? `Great work! Your photo looks like a real submission for "${quest?.title || "the quest"}".`
      : `Could not verify "${quest?.title || "the quest"}" in this photo. ${
          nextAttempt === 1 ? "You have 1 retry left!" : "No retries remaining for today."
        }`;

    if (quest) {
      quest.status = newStatus;
      quest.attempts_used = nextAttempt;
      quest.attempts_remaining = Math.max(0, 2 - nextAttempt);
      quest.points_awarded = ptsAwarded;
      quest.last_submission = {
        attempt_number: nextAttempt,
        verdict: passed ? "passed" : "failed",
        is_duplicate_hash: isDup,
        confidence: passed ? 0.91 : 0.78,
        feedback_reason: feedbackReason,
      };
    }

    const logId = store.nextLogId++;
    const subId = store.nextSubId++;
    store.usageLogs.unshift({
      id: logId,
      user_id: userRow.id,
      submission_id: subId,
      provider: "static-demo",
      model: "llama-4-scout-17b-16e-instruct",
      prompt_tokens: 410,
      completion_tokens: 85,
      total_tokens: 495,
      latency_ms: 340,
      estimated_cost_usd: 0.000074,
      verdict: passed ? "passed" : "failed",
      created_at: new Date().toISOString().replace("T", " ").slice(0, 19),
    });

    saveDemoStore(store);
    const { password: _p, ...cleanUser } = userRow;

    return {
      fallbackMode: true,
      result: {
        submission_id: subId,
        daily_quest_id: params.dailyQuestId,
        attempt_number: nextAttempt,
        max_attempts: 2,
        retries_remaining: newStatus === "retry_pending" ? 1 : 0,
        verdict: passed ? "passed" : "failed",
        status: newStatus,
        is_duplicate_hash: isDup,
        image_hash: hash,
        points_awarded: ptsAwarded,
        feedback_reason: feedbackReason,
        confidence: passed ? 0.91 : 0.78,
        vision_meta: {
          model_used: "llama-4-scout-17b-16e-instruct (demo)",
          prompt_tokens: 410,
          completion_tokens: 85,
          latency_ms: 340,
        },
        user: cleanUser,
        clock,
      },
    };
  }
}

export async function fetchLeaderboard(
  demoTime: string | null
): Promise<{ leaderboard: LeaderboardEntry[]; fallbackMode: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/leaderboard.php`, {
      headers: buildHeaders(demoTime),
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || "Failed to load leaderboard"));
    }
    return {
      leaderboard: (data.leaderboard as LeaderboardEntry[]) || [],
      fallbackMode: false,
    };
  } catch {
    const store = loadDemoStore();
    const sorted = [...store.users]
      .sort(
        (a, b) =>
          b.total_score - a.total_score ||
          b.current_streak - a.current_streak ||
          a.id - b.id
      )
      .slice(0, 50)
      .map((u, idx) => {
        const { password: _p, ...clean } = u;
        return { ...clean, rank: idx + 1 };
      });
    return { leaderboard: sorted, fallbackMode: true };
  }
}

export async function fetchUsageTelemetry(
  userId: number | null
): Promise<{ summary: UsageSummary; logs: UsageLogEntry[]; fallbackMode: boolean }> {
  try {
    const q = userId ? `?user_id=${userId}` : "";
    const res = await fetch(`${API_BASE}/usage.php${q}`);
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || "Failed to load usage logs"));
    }
    return {
      summary: data.summary as UsageSummary,
      logs: (data.logs as UsageLogEntry[]) || [],
      fallbackMode: false,
    };
  } catch {
    const store = loadDemoStore();
    const filtered = userId
      ? store.usageLogs.filter((l) => l.user_id === userId)
      : store.usageLogs;
    const totalPrompt = filtered.reduce((acc, l) => acc + l.prompt_tokens, 0);
    const totalComp = filtered.reduce((acc, l) => acc + l.completion_tokens, 0);
    const totalTokens = filtered.reduce((acc, l) => acc + l.total_tokens, 0);
    const totalCost = filtered.reduce((acc, l) => acc + Number(l.estimated_cost_usd), 0);
    const avgLatency =
      filtered.length > 0
        ? Math.round(filtered.reduce((acc, l) => acc + l.latency_ms, 0) / filtered.length)
        : 0;

    return {
      fallbackMode: true,
      summary: {
        total_calls: filtered.length,
        total_prompt_tokens: totalPrompt,
        total_completion_tokens: totalComp,
        total_tokens: totalTokens,
        avg_latency_ms: avgLatency,
        total_cost_usd: Number(totalCost.toFixed(6)),
      },
      logs: filtered.slice(0, 30),
    };
  }
}