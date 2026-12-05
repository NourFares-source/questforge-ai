import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Award,
  CheckCircle2,
  Clock,
  Flame,
  LogOut,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  Upload,
  UserPlus,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  acceptDailyQuest,
  authenticatePlayer,
  fetchDailyQuests,
  fetchLeaderboard,
  fetchUsageTelemetry,
  submitQuestPhoto,
} from "./api";
import type {
  AgeGroup,
  ClockState,
  DailyQuestItem,
  LeaderboardEntry,
  PlayerUser,
  UsageLogEntry,
  UsageSummary,
} from "./types";

const AVATARS = ["🦊", "🦁", "🎨", "🚀", "🌿", "🐉", "📚", "⚡"];

export function App() {
  const [user, setUser] = useState<PlayerUser | null>(() => {
    const saved = localStorage.getItem("qf_active_user");
    return saved ? (JSON.parse(saved) as PlayerUser) : null;
  });

  const [activeTab, setActiveTab] = useState<"quests" | "leaderboard" | "usage">("quests");
  const [demoTime, setDemoTime] = useState<string | null>(null);
  const [clock, setClock] = useState<ClockState | null>(null);
  const [curfewLocked, setCurfewLocked] = useState(false);
  const [quests, setQuests] = useState<DailyQuestItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [usageLogs, setUsageLogs] = useState<UsageLogEntry[]>([]);
  const [fallbackMode, setFallbackMode] = useState(false);

  const [busyId, setBusyId] = useState<number | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Record<number, File | null>>({});
  const [banner, setBanner] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(
    null
  );

  // Auth form state: first-time browsers default to "register" with empty fields
  const [authMode, setAuthMode] = useState<"login" | "register">(() => {
    return localStorage.getItem("qf_has_visited") === "1" ? "login" : "register";
  });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [ageGroup, setAgeGroup] = useState<AgeGroup>("9-11");
  const [avatarEmoji, setAvatarEmoji] = useState("🦊");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const persistUser = useCallback((u: PlayerUser | null) => {
    setUser(u);
    if (u) {
      localStorage.setItem("qf_has_visited", "1");
      localStorage.setItem("qf_active_user", JSON.stringify(u));
    } else {
      localStorage.removeItem("qf_active_user");
      setAuthMode("login");
      setUsername("");
      setPassword("");
      setDisplayName("");
      setAuthError(null);
    }
  }, []);

  const refreshAllForUser = useCallback(
    async (userId: number, activeDemoTime: string | null) => {
      try {
        const qRes = await fetchDailyQuests(userId, activeDemoTime);
        setQuests(qRes.quests);
        setClock(qRes.clock);
        setCurfewLocked(qRes.curfew_locked);
        setFallbackMode(qRes.fallbackMode);
        persistUser(qRes.user);

        const lbRes = await fetchLeaderboard(activeDemoTime);
        setLeaderboard(lbRes.leaderboard);

        const usgRes = await fetchUsageTelemetry(userId);
        setUsageSummary(usgRes.summary);
        setUsageLogs(usgRes.logs);
      } catch (e) {
        setBanner({
          type: "err",
          text: e instanceof Error ? e.message : "Could not refresh dashboard.",
        });
      }
    },
    [persistUser]
  );

  useEffect(() => {
    if (!user?.id) return;
    void refreshAllForUser(user.id, demoTime);
  }, [user?.id, demoTime, refreshAllForUser]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await authenticatePlayer({
        action: authMode,
        username,
        password,
        display_name: displayName || undefined,
        age_group: ageGroup,
        avatar_emoji: avatarEmoji,
        demoTime,
      });
      setClock(res.clock);
      setFallbackMode(res.fallbackMode);
      persistUser(res.user);
      setBanner({
        type: "ok",
        text:
          authMode === "register"
            ? `Account created for ${res.user.display_name}! Two daily quests await.`
            : `Welcome back, ${res.user.display_name}!`,
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAccept = async (dailyQuestId: number) => {
    if (!user) return;
    setBusyId(dailyQuestId);
    setBanner(null);
    try {
      const res = await acceptDailyQuest(user.id, dailyQuestId, demoTime);
      setFallbackMode(res.fallbackMode);
      setBanner({
        type: "ok",
        text: "Quest accepted! Complete it in real life and upload a fresh photo of your result.",
      });
      await refreshAllForUser(user.id, demoTime);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Could not accept quest.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitPhoto = async (dailyQuestId: number) => {
    if (!user) return;
    const file = selectedFiles[dailyQuestId];
    if (!file) {
      setBanner({ type: "warn", text: "Please select a photo first before submitting." });
      return;
    }

    setBusyId(dailyQuestId);
    setBanner(null);
    try {
      const { result, fallbackMode: fb } = await submitQuestPhoto({
        userId: user.id,
        dailyQuestId,
        file,
        demoTime,
      });
      setFallbackMode(fb);
      persistUser(result.user);
      setSelectedFiles((prev) => ({ ...prev, [dailyQuestId]: null }));

      if (result.verdict === "passed") {
        setBanner({
          type: "ok",
          text: `Quest Passed (+${result.points_awarded} XP)! ${result.feedback_reason}`,
        });
      } else {
        setBanner({
          type: "warn",
          text: `${result.feedback_reason} (Attempt ${result.attempt_number}/${result.max_attempts})`,
        });
      }

      await refreshAllForUser(result.user.id, demoTime);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Photo submission error.",
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl">
          <div className="flex items-center gap-3 mb-2">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-bold tracking-tight">QuestForge AI</h1>
              <p className="text-xs text-slate-400">
                2 Daily Offline Quests • 7:00 AM – 6:00 PM Curfew • Vision Verified
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800 my-5">
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setAuthError(null);
              }}
              className={`py-2 text-sm font-medium rounded-lg transition ${
                authMode === "login"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode("register");
                setAuthError(null);
              }}
              className={`py-2 text-sm font-medium rounded-lg transition flex items-center justify-center gap-1.5 ${
                authMode === "register"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <UserPlus className="h-4 w-4" />
              Create Account
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Choose a player username"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm focus:outline-none focus:border-amber-400"
              />
            </div>

            {authMode === "register" && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Player Name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="What should we call you?"
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Age Group
                    </label>
                    <select
                      value={ageGroup}
                      onChange={(e) => setAgeGroup(e.target.value as AgeGroup)}
                      className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm focus:outline-none focus:border-amber-400"
                    >
                      <option value="6-8">6–8 years</option>
                      <option value="9-11">9–11 years</option>
                      <option value="12-14">12–14 years</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Avatar</label>
                    <div className="flex flex-wrap gap-1.5">
                      {AVATARS.slice(0, 4).map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => setAvatarEmoji(em)}
                          className={`h-9 w-9 rounded-lg border text-base ${
                            avatarEmoji === em
                              ? "border-amber-400 bg-amber-500/20"
                              : "border-slate-800 bg-slate-950"
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm focus:outline-none focus:border-amber-400"
              />
            </div>

            {authError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 text-sm transition"
            >
              {authSubmitting
                ? "Please wait..."
                : authMode === "register"
                ? "Create Player Account"
                : "Enter QuestForge"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const chartData = usageLogs
    .slice(0, 8)
    .reverse()
    .map((l) => ({
      name: `#${l.id}`,
      tokens: l.total_tokens,
      latency: l.latency_ms,
    }));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-2xl">{user.avatar_emoji}</span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-base sm:text-lg">{user.display_name}</h1>
                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                  @{user.username}
                </span>
                {fallbackMode && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    Static Demo Mode
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                Active Hours: 07:00 – 18:00
                {clock ? ` • Current: ${clock.time}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 px-3 py-1.5 text-xs font-semibold text-amber-300">
              <Award className="h-4 w-4" />
              {user.total_score} XP
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-orange-500/15 border border-orange-500/30 px-3 py-1.5 text-xs font-semibold text-orange-300">
              <Flame className="h-4 w-4" />
              {user.current_streak}d Streak
            </div>

            <select
              aria-label="Demo Clock Simulator"
              value={demoTime ?? ""}
              onChange={(e) => setDemoTime(e.target.value === "" ? null : e.target.value)}
              className="rounded-xl bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400"
            >
              <option value="">Live Clock</option>
              <option value="14:00">Test 14:00 (Open)</option>
              <option value="20:30">Test 20:30 (Curfew)</option>
            </select>

            <button
              type="button"
              onClick={() => void refreshAllForUser(user.id, demoTime)}
              title="Refresh"
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <RefreshCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => persistUser(null)}
              title="Sign Out"
              className="p-2 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-w-6xl mx-auto px-4 flex gap-2 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab("quests")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
              activeTab === "quests"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Today&apos;s Side Quests (Max 2)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("leaderboard")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
              activeTab === "leaderboard"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
            }`}
          >
            <Trophy className="h-3.5 w-3.5" />
            Top 50 Leaderboard
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("usage")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
              activeTab === "usage"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            AI Usage &amp; Logs
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {banner && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between ${
              banner.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-200"
                : banner.type === "warn"
                ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
                : "bg-rose-500/10 border-rose-500/40 text-rose-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs opacity-70 hover:opacity-100 ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === "quests" && (
          <>
            {curfewLocked ? (
              <div className="rounded-2xl bg-slate-900 border border-indigo-500/30 p-8 text-center space-y-3">
                <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
                  <Moon className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold">Curfew Mode Active — Screen-Time Rest</h2>
                <p className="text-sm text-slate-400 max-w-md mx-auto">
                  QuestForge AI runs from <strong className="text-slate-200">7:00 AM to 6:00 PM</strong>{" "}
                  so kids can wind down for dinner and sleep. Come back tomorrow morning at 7:00 AM!
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {quests.map((q) => {
                  const canAccept = q.status === "assigned";
                  const canSubmit = q.status === "accepted" || q.status === "retry_pending";
                  const isBusy = busyId === q.daily_quest_id;

                  return (
                    <div
                      key={q.daily_quest_id}
                      className="rounded-2xl bg-slate-900 border border-slate-800 p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                            Quest #{q.slot_number} • {q.category}
                          </span>
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300">
                            +{q.points} XP
                          </span>
                        </div>

                        <h3 className="text-lg font-bold">{q.title}</h3>
                        <p className="text-sm text-slate-300 leading-relaxed">{q.description}</p>

                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                          <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 font-medium">
                            Status: {q.status.replace("_", " ")}
                          </span>
                          <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300">
                            Attempts Used: {q.attempts_used} / 2
                          </span>
                        </div>

                        {q.last_submission && (
                          <div
                            className={`rounded-xl border p-3 text-xs space-y-1 ${
                              q.last_submission.verdict === "passed"
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                                : "bg-rose-500/10 border-rose-500/30 text-rose-200"
                            }`}
                          >
                            <div className="font-semibold flex items-center gap-1.5">
                              {q.last_submission.verdict === "passed" ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                              ) : (
                                <ShieldAlert className="h-4 w-4 text-rose-400" />
                              )}
                              Attempt {q.last_submission.attempt_number}:{" "}
                              {q.last_submission.verdict.toUpperCase()}
                            </div>
                            <p>{q.last_submission.feedback_reason}</p>
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-800 space-y-3">
                        {canAccept && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAccept(q.daily_quest_id)}
                            className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 text-sm transition"
                          >
                            {isBusy ? "Accepting..." : "Accept Quest"}
                          </button>
                        )}

                        {canSubmit && (
                          <div className="space-y-2.5">
                            <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 hover:border-amber-400 bg-slate-950 px-3 py-2.5 text-xs text-slate-300 cursor-pointer">
                              <Upload className="h-4 w-4 text-amber-400" />
                              <span>
                                {selectedFiles[q.daily_quest_id]?.name ||
                                  `Choose fresh photo (Attempt ${q.attempts_used + 1} of 2)`}
                              </span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0] ?? null;
                                  setSelectedFiles((prev) => ({
                                    ...prev,
                                    [q.daily_quest_id]: f,
                                  }));
                                }}
                              />
                            </label>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSubmitPhoto(q.daily_quest_id)}
                              className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 text-sm transition"
                            >
                              {isBusy ? "Verifying with AI..." : "Submit Photo for AI Check"}
                            </button>
                          </div>
                        )}

                        {q.status === "passed" && (
                          <div className="text-center text-xs font-semibold text-emerald-300 py-1">
                            Completed! +{q.points_awarded} XP added to your score.
                          </div>
                        )}

                        {q.status === "failed_final" && (
                          <div className="text-center text-xs text-slate-400 py-1">
                            Both attempts used for today. Streak stays intact if another quest passes!
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === "leaderboard" && (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <h2 className="font-bold text-base">Top 50 XP Leaderboard</h2>
              <span className="text-xs text-slate-400">{leaderboard.length} players</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-3 px-4">Rank</th>
                    <th className="py-3 px-4">Player</th>
                    <th className="py-3 px-4">Age</th>
                    <th className="py-3 px-4">Streak</th>
                    <th className="py-3 px-4 text-right">XP Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {leaderboard.map((row) => (
                    <tr
                      key={row.id}
                      className={row.id === user.id ? "bg-amber-500/10" : "hover:bg-slate-800/40"}
                    >
                      <td className="py-3 px-4 font-bold text-amber-400">#{row.rank}</td>
                      <td className="py-3 px-4">
                        <span className="mr-2">{row.avatar_emoji}</span>
                        <span className="font-semibold">{row.display_name}</span>
                        <span className="text-xs text-slate-400 ml-2">@{row.username}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300">{row.age_group}</td>
                      <td className="py-3 px-4 text-xs text-orange-300 font-medium">
                        🔥 {row.current_streak}d
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-slate-100">
                        {row.total_score} XP
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "usage" && (
          <div className="space-y-5">
            {usageSummary && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <div className="text-xs text-slate-400">Vision Calls</div>
                  <div className="text-2xl font-bold mt-1">{usageSummary.total_calls}</div>
                </div>
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <div className="text-xs text-slate-400">Total Tokens</div>
                  <div className="text-2xl font-bold mt-1">{usageSummary.total_tokens}</div>
                </div>
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <div className="text-xs text-slate-400">Avg Latency</div>
                  <div className="text-2xl font-bold mt-1">{usageSummary.avg_latency_ms} ms</div>
                </div>
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <div className="text-xs text-slate-400">Est. Spend</div>
                  <div className="text-2xl font-bold mt-1">
                    ${Number(usageSummary.total_cost_usd).toFixed(5)}
                  </div>
                </div>
              </div>
            )}

            {chartData.length > 0 && (
              <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                <h3 className="text-sm font-bold mb-3">Recent Verification Tokens</h3>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} />
                      <YAxis stroke="#94a3b8" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          borderColor: "#334155",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="tokens" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800 text-sm font-bold">
                Recent AI Usage Logs
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-slate-400 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">ID</th>
                      <th className="py-2.5 px-4">Model</th>
                      <th className="py-2.5 px-4">Verdict</th>
                      <th className="py-2.5 px-4">Tokens</th>
                      <th className="py-2.5 px-4">Latency</th>
                      <th className="py-2.5 px-4 text-right">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {usageLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2.5 px-4 font-mono">#{l.id}</td>
                        <td className="py-2.5 px-4 font-mono">{l.model}</td>
                        <td className="py-2.5 px-4 uppercase font-semibold">{l.verdict}</td>
                        <td className="py-2.5 px-4">{l.total_tokens}</td>
                        <td className="py-2.5 px-4">{l.latency_ms} ms</td>
                        <td className="py-2.5 px-4 text-right font-mono">
                          ${Number(l.estimated_cost_usd).toFixed(6)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;