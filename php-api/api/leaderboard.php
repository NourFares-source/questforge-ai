<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/env_and_db.php';
require_once __DIR__ . '/../lib/curfew.php';

applyCorsAndJsonHeaders();

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(405, ['error' => 'Method not allowed']);
}

$pdo = getDb();
$clock = getEffectiveClock();

$stmt = $pdo->query(
    "SELECT id, username, display_name, age_group, avatar_emoji,
            total_score, current_streak, longest_streak, last_completed_date
     FROM users
     ORDER BY total_score DESC, current_streak DESC, id ASC
     LIMIT 50"
);
$rows = $stmt->fetchAll();

$leaderboard = [];
foreach ($rows as $idx => $r) {
    $leaderboard[] = [
        'rank' => $idx + 1,
        'id' => (int)$r['id'],
        'username' => $r['username'],
        'display_name' => $r['display_name'],
        'age_group' => $r['age_group'],
        'avatar_emoji' => $r['avatar_emoji'],
        'total_score' => (int)$r['total_score'],
        'current_streak' => (int)$r['current_streak'],
        'longest_streak' => (int)$r['longest_streak'],
        'last_completed_date' => $r['last_completed_date'],
    ];
}

jsonResponse(200, [
    'limit' => 50,
    'count' => count($leaderboard),
    'leaderboard' => $leaderboard,
    'clock' => $clock,
]);