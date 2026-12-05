export type AgeGroup = "6-8" | "9-11" | "12-14";

export type QuestStatus =
  | "assigned"
  | "accepted"
  | "retry_pending"
  | "passed"
  | "failed_final";

export interface PlayerUser {
  id: number;
  username: string;
  display_name: string;
  age_group: AgeGroup;
  avatar_emoji: string;
  total_score: number;
  current_streak: number;
  longest_streak: number;
  last_completed_date: string | null;
  streak_active_today?: boolean;
}

export interface ClockState {
  date: string;
  time: string;
  timezone: string;
  minutes_since_midnight: number;
  is_within_curfew: boolean;
  demo_time_applied: boolean;
  curfew_window: string;
}

export interface LastSubmissionInfo {
  attempt_number: number;
  verdict: "passed" | "failed";
  is_duplicate_hash: number | boolean;
  confidence: number | string;
  feedback_reason: string;
  created_at?: string;
}

export interface DailyQuestItem {
  daily_quest_id: number;
  slot_number: number;
  status: QuestStatus;
  attempts_used: number;
  attempts_remaining: number;
  points_awarded: number;
  quest_id: number;
  title: string;
  description: string;
  category: string;
  points: number;
  verification_prompt: string;
  last_submission: LastSubmissionInfo | null;
}

export interface SubmitResponse {
  submission_id: number;
  daily_quest_id: number;
  attempt_number: number;
  max_attempts: number;
  retries_remaining: number;
  verdict: "passed" | "failed";
  status: QuestStatus;
  is_duplicate_hash: boolean;
  image_hash: string;
  points_awarded: number;
  feedback_reason: string;
  confidence: number;
  vision_meta: {
    model_used: string;
    prompt_tokens: number;
    completion_tokens: number;
    latency_ms: number;
  };
  user: PlayerUser;
  clock: ClockState;
}

export interface LeaderboardEntry extends PlayerUser {
  rank: number;
}

export interface UsageSummary {
  total_calls: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  total_tokens: number;
  avg_latency_ms: number;
  total_cost_usd: number;
}

export interface UsageLogEntry {
  id: number;
  user_id: number | null;
  submission_id: number | null;
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms: number;
  estimated_cost_usd: number | string;
  verdict: string;
  created_at: string;
}