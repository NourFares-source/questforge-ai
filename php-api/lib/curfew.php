<?php
declare(strict_types=1);

require_once __DIR__ . '/env_and_db.php';

function getEffectiveClock(array $input = []): array
{
    $tzName = envVal('APP_TIMEZONE', 'Asia/Beirut');
    try {
        $tz = new DateTimeZone($tzName);
    } catch (Throwable) {
        $tz = new DateTimeZone('UTC');
    }

    $now = new DateTimeImmutable('now', $tz);
    $dateStr = $now->format('Y-m-d');
    $timeStr = $now->format('H:i');

    $headerDemo = $_SERVER['HTTP_X_DEMO_TIME'] ?? '';
    $paramDemo  = $_GET['demo_time'] ?? ($input['demo_time'] ?? '');
    $candidate  = trim((string)($headerDemo !== '' ? $headerDemo : $paramDemo));

    $demoApplied = false;
    if ($candidate !== '' && preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/', $candidate)) {
        $timeStr = $candidate;
        $demoApplied = true;
    }

    [$hh, $mm] = array_map('intval', explode(':', $timeStr));
    $minutes = $hh * 60 + $mm;

    // Allowed operating window: 07:00 (420 mins) through 18:00 (1080 mins)
    $isWithinCurfew = ($minutes >= 420 && $minutes <= 1080);

    return [
        'date' => $dateStr,
        'time' => $timeStr,
        'timezone' => $tz->getName(),
        'minutes_since_midnight' => $minutes,
        'is_within_curfew' => $isWithinCurfew,
        'demo_time_applied' => $demoApplied,
        'curfew_window' => '07:00 - 18:00',
    ];
}

function enforceCurfewOr403(array $clock): void
{
    if (!$clock['is_within_curfew']) {
        jsonResponse(403, [
            'error' => 'CURFEW_LOCKED',
            'message' => 'QuestForge AI is closed after 6:00 PM and before 7:00 AM so kids can rest and reduce screen time.',
            'clock' => $clock,
        ]);
    }
}

function syncUserStreakForClock(PDO $pdo, int $userId, string $todayDate): array
{
    $stmt = $pdo->prepare(
        "SELECT id, username, display_name, age_group, avatar_emoji,
                total_score, current_streak, longest_streak, last_completed_date
         FROM users WHERE id = :id LIMIT 1"
    );
    $stmt->execute([':id' => $userId]);
    $user = $stmt->fetch();
    if (!$user) {
        return [];
    }

    $currentStreak = (int)$user['current_streak'];
    $longestStreak = (int)$user['longest_streak'];
    $lastDate = $user['last_completed_date'];

    $yesterday = (new DateTimeImmutable($todayDate))->modify('-1 day')->format('Y-m-d');

    // If the user didn't complete at least one quest on yesterday (or earlier), streak resets to 0
    if ($currentStreak > 0 && $lastDate !== null && $lastDate !== $todayDate && $lastDate < $yesterday) {
        $currentStreak = 0;
        $upd = $pdo->prepare("UPDATE users SET current_streak = 0 WHERE id = :id");
        $upd->execute([':id' => $userId]);
    }

    $user['current_streak'] = $currentStreak;
    $user['longest_streak'] = $longestStreak;
    $user['total_score'] = (int)$user['total_score'];
    $user['streak_active_today'] = ($lastDate === $todayDate);

    return $user;
}