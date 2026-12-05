import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import dotenv from "dotenv";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || "questforge_ai",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASS || "",
  waitForConnections: true,
  connectionLimit: 10,
  timezone: "Z",
});

const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Beirut";

interface ClockInfo {
  dateStr: string;
  timeStr: string;
  minutesSinceMidnight: number;
  isWithinCurfew: boolean;
}

function getEffectiveClock(demoTime?: string): ClockInfo {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(new Date());
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const dateStr = `${map.get("year")}-${map.get("month")}-${map.get("day")}`;

  let timeStr = `${map.get("hour")}:${map.get("minute")}`;
  if (demoTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(demoTime)) {
    timeStr = demoTime;
  }

  const [hhRaw, mmRaw] = timeStr.split(":");
  const hh = Number(hhRaw ?? 0);
  const mm = Number(mmRaw ?? 0);
  const minutesSinceMidnight = hh * 60 + mm;
  // Allowed window: 07:00 (420 mins) through 18:00 (1080 mins)
  const isWithinCurfew = minutesSinceMidnight >= 420 && minutesSinceMidnight <= 1080;

  return { dateStr, timeStr, minutesSinceMidnight, isWithinCurfew };
}

function yesterdayOf(dateStr: string): string {
  const [yRaw, mRaw, dRaw] = dateStr.split("-");
  const y = Number(yRaw ?? 1970);
  const m = Number(mRaw ?? 1);
  const d = Number(dRaw ?? 1);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return dt.toISOString().slice(0, 10);
}

function toJsonResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

const server = new McpServer({
  name: "questforge-mcp-server",
  version: "1.0.0",
});

server.tool(
  "get_player_profile",
  "Fetch a player's XP score, streak status, and current curfew window check.",
  {
    userId: z.number().int().positive(),
    demoTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  },
  async ({ userId, demoTime }) => {
    const clock = getEffectiveClock(demoTime);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, username, display_name, age_group, avatar_emoji,
              total_score, current_streak, longest_streak,
              DATE_FORMAT(last_completed_date, '%Y-%m-%d') AS last_completed_date
       FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );

    const user = rows[0];
    if (!user) {
      return toJsonResult({ error: "User not found" }, true);
    }

    let effectiveStreak = Number(user.current_streak);
    const yesterday = yesterdayOf(clock.dateStr);
    if (
      effectiveStreak > 0 &&
      user.last_completed_date &&
      user.last_completed_date !== clock.dateStr &&
      user.last_completed_date < yesterday
    ) {
      effectiveStreak = 0;
    }

    return toJsonResult({
      user: {
        ...user,
        effective_streak: effectiveStreak,
      },
      clock,
    });
  }
);

server.tool(
  "assign_or_fetch_daily_quests",
  "Fetch today's assigned side quests (up to 2 per day) for a player, or assign 2 random age-appropriate quests during 07:00-18:00.",
  {
    userId: z.number().int().positive(),
    demoTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  },
  async ({ userId, demoTime }) => {
    const clock = getEffectiveClock(demoTime);
    if (!clock.isWithinCurfew) {
      return toJsonResult(
        {
          error: "CURFEW_LOCKED",
          message: "QuestForge AI only operates between 07:00 and 18:00.",
          clock,
        },
        true
      );
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [users] = await conn.query<RowDataPacket[]>(
        "SELECT id, age_group FROM users WHERE id = ? FOR UPDATE",
        [userId]
      );
      if (!users[0]) {
        await conn.rollback();
        return toJsonResult({ error: "User not found" }, true);
      }

      const [existing] = await conn.query<RowDataPacket[]>(
        `SELECT dq.id, dq.slot_number, dq.status, dq.attempts_used, dq.points_awarded,
                qc.id AS quest_id, qc.title, qc.description, qc.category, qc.points, qc.verification_prompt
         FROM daily_quests dq
         JOIN quest_catalog qc ON qc.id = dq.quest_id
         WHERE dq.user_id = ? AND dq.quest_date = ?
         ORDER BY dq.slot_number ASC`,
        [userId, clock.dateStr]
      );

      if (existing.length < 2) {
        const existingQuestIds = existing.map((r) => Number(r.quest_id));
        const needed = 2 - existing.length;

        let catalogQuery = "SELECT id FROM quest_catalog WHERE is_active = 1";
        const params: unknown[] = [];
        if (existingQuestIds.length > 0) {
          catalogQuery += ` AND id NOT IN (${existingQuestIds.map(() => "?").join(",")})`;
          params.push(...existingQuestIds);
        }
        catalogQuery += " ORDER BY RAND() LIMIT ?";
        params.push(needed);

        const [picks] = await conn.query<RowDataPacket[]>(catalogQuery, params);
        const usedSlots = new Set(existing.map((r) => Number(r.slot_number)));
        const availableSlots = [1, 2].filter((s) => !usedSlots.has(s));
        const pairCount = Math.min(picks.length, availableSlots.length);

        for (let i = 0; i < pairCount; i++) {
          const pick = picks[i];
          const slot = availableSlots[i];
          if (pick && slot !== undefined) {
            await conn.query(
              `INSERT INTO daily_quests (user_id, quest_id, quest_date, slot_number, status)
               VALUES (?, ?, ?, ?, 'assigned')`,
              [userId, pick.id, clock.dateStr, slot]
            );
          }
        }
      }

      const [quests] = await conn.query<RowDataPacket[]>(
        `SELECT dq.id AS daily_quest_id, dq.slot_number, dq.status, dq.attempts_used, dq.points_awarded,
                qc.id AS quest_id, qc.title, qc.description, qc.category, qc.points, qc.verification_prompt
         FROM daily_quests dq
         JOIN quest_catalog qc ON qc.id = dq.quest_id
         WHERE dq.user_id = ? AND dq.quest_date = ?
         ORDER BY dq.slot_number ASC`,
        [userId, clock.dateStr]
      );

      await conn.commit();
      return toJsonResult({
        quest_date: clock.dateStr,
        clock,
        quests,
      });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
);

server.tool(
  "accept_quest",
  "Mark an assigned daily quest as accepted by the player during active hours (07:00-18:00).",
  {
    userId: z.number().int().positive(),
    dailyQuestId: z.number().int().positive(),
    demoTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  },
  async ({ userId, dailyQuestId, demoTime }) => {
    const clock = getEffectiveClock(demoTime);
    if (!clock.isWithinCurfew) {
      return toJsonResult(
        { error: "CURFEW_LOCKED", message: "Curfew active outside 07:00-18:00.", clock },
        true
      );
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT id, status FROM daily_quests WHERE id = ? AND user_id = ? LIMIT 1",
      [dailyQuestId, userId]
    );
    const questRow = rows[0];
    if (!questRow) {
      return toJsonResult({ error: "Daily quest not found for this user" }, true);
    }
    if (questRow.status !== "assigned") {
      return toJsonResult(
        { error: `Cannot accept quest in status '${String(questRow.status)}'` },
        true
      );
    }

    await pool.query(
      "UPDATE daily_quests SET status = 'accepted', accepted_at = NOW() WHERE id = ?",
      [dailyQuestId]
    );

    return toJsonResult({ daily_quest_id: dailyQuestId, status: "accepted" });
  }
);

server.tool(
  "apply_verification_outcome",
  "Apply a vision AI verification verdict ('passed' or 'failed') to a daily quest, updating XP score, retry state (max 2 attempts), and daily streak.",
  {
    userId: z.number().int().positive(),
    dailyQuestId: z.number().int().positive(),
    verdict: z.enum(["passed", "failed"]),
    feedbackReason: z.string().min(1),
    demoTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  },
  async ({ userId, dailyQuestId, verdict, feedbackReason, demoTime }) => {
    const clock = getEffectiveClock(demoTime);
    if (!clock.isWithinCurfew) {
      return toJsonResult(
        { error: "CURFEW_LOCKED", message: "Curfew active outside 07:00-18:00.", clock },
        true
      );
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [dqRows] = await conn.query<RowDataPacket[]>(
        `SELECT dq.id, dq.user_id, dq.quest_date, dq.status, dq.attempts_used, qc.points
         FROM daily_quests dq
         JOIN quest_catalog qc ON qc.id = dq.quest_id
         WHERE dq.id = ? AND dq.user_id = ? FOR UPDATE`,
        [dailyQuestId, userId]
      );

      const dq = dqRows[0];
      if (!dq) {
        await conn.rollback();
        return toJsonResult({ error: "Daily quest not found" }, true);
      }

      if (!["accepted", "retry_pending"].includes(String(dq.status))) {
        await conn.rollback();
        return toJsonResult(
          { error: `Quest is already finalized with status '${String(dq.status)}'` },
          true
        );
      }

      const nextAttempt = Number(dq.attempts_used) + 1;
      if (nextAttempt > 2) {
        await conn.rollback();
        return toJsonResult({ error: "Maximum 2 attempts reached" }, true);
      }

      const [uRows] = await conn.query<RowDataPacket[]>(
        `SELECT id, total_score, current_streak, longest_streak,
                DATE_FORMAT(last_completed_date, '%Y-%m-%d') AS last_completed_date
         FROM users WHERE id = ? FOR UPDATE`,
        [userId]
      );
      const user = uRows[0];
      if (!user) {
        await conn.rollback();
        return toJsonResult({ error: "User not found" }, true);
      }

      let newStatus: "passed" | "retry_pending" | "failed_final";
      let pointsAwarded = 0;
      let newScore = Number(user.total_score);
      let newStreak = Number(user.current_streak);
      let longestStreak = Number(user.longest_streak);
      let lastCompletedDate: string | null = user.last_completed_date
        ? String(user.last_completed_date)
        : null;

      if (verdict === "passed") {
        newStatus = "passed";
        pointsAwarded = Number(dq.points);
        newScore += pointsAwarded;

        const yesterday = yesterdayOf(clock.dateStr);
        if (lastCompletedDate === clock.dateStr) {
          newStreak = Math.max(1, newStreak);
        } else if (lastCompletedDate === yesterday) {
          newStreak += 1;
        } else {
          newStreak = 1;
        }
        longestStreak = Math.max(longestStreak, newStreak);
        lastCompletedDate = clock.dateStr;

        await conn.query(
          `UPDATE daily_quests
           SET status = ?, attempts_used = ?, points_awarded = ?, completed_at = NOW()
           WHERE id = ?`,
          [newStatus, nextAttempt, pointsAwarded, dailyQuestId]
        );

        await conn.query(
          `UPDATE users
           SET total_score = ?, current_streak = ?, longest_streak = ?, last_completed_date = ?
           WHERE id = ?`,
          [newScore, newStreak, longestStreak, lastCompletedDate, userId]
        );
      } else {
        newStatus = nextAttempt === 1 ? "retry_pending" : "failed_final";
        await conn.query(
          `UPDATE daily_quests
           SET status = ?, attempts_used = ?, points_awarded = 0
           WHERE id = ?`,
          [newStatus, nextAttempt, dailyQuestId]
        );
      }

      await conn.commit();
      return toJsonResult({
        daily_quest_id: dailyQuestId,
        verdict,
        status: newStatus,
        attempt_number: nextAttempt,
        retries_remaining: newStatus === "retry_pending" ? 1 : 0,
        points_awarded: pointsAwarded,
        total_score: newScore,
        current_streak: newStreak,
        longest_streak: longestStreak,
        feedback_reason: feedbackReason,
      });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
);

server.tool(
  "get_leaderboard",
  "Retrieve the Top-50 players ranked by total XP score and streak.",
  {
    limit: z.number().int().min(1).max(50).optional(),
  },
  async ({ limit = 50 }) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, username, display_name, age_group, avatar_emoji,
              total_score, current_streak, longest_streak,
              DATE_FORMAT(last_completed_date, '%Y-%m-%d') AS last_completed_date
       FROM users
       ORDER BY total_score DESC, current_streak DESC, id ASC
       LIMIT ?`,
      [limit]
    );

    const ranked = rows.map((row, idx) => ({
      rank: idx + 1,
      ...row,
    }));

    return toJsonResult({ count: ranked.length, leaderboard: ranked });
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("MCP server failed to start:", err);
  process.exit(1);
});