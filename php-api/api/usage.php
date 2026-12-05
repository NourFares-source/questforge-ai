<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/env_and_db.php';

applyCorsAndJsonHeaders();

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(405, ['error' => 'Method not allowed']);
}

$pdo = getDb();
$userId = isset($_GET['user_id']) && (int)$_GET['user_id'] > 0 ? (int)$_GET['user_id'] : null;

if ($userId !== null) {
    $sumStmt = $pdo->prepare(
        "SELECT COUNT(*) AS total_calls,
                COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
                COALESCE(SUM(total_tokens), 0) AS total_tokens,
                COALESCE(ROUND(AVG(latency_ms)), 0) AS avg_latency_ms,
                COALESCE(SUM(estimated_cost_usd), 0) AS total_cost_usd
         FROM ai_usage_logs WHERE user_id = :uid"
    );
    $sumStmt->execute([':uid' => $userId]);
    $summary = $sumStmt->fetch() ?: [];

    $logStmt = $pdo->prepare(
        "SELECT id, user_id, submission_id, provider, model,
                prompt_tokens, completion_tokens, total_tokens,
                latency_ms, estimated_cost_usd, verdict, created_at
         FROM ai_usage_logs
         WHERE user_id = :uid
         ORDER BY id DESC LIMIT 30"
    );
    $logStmt->execute([':uid' => $userId]);
    $logs = $logStmt->fetchAll();
} else {
    $sumStmt = $pdo->query(
        "SELECT COUNT(*) AS total_calls,
                COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
                COALESCE(SUM(total_tokens), 0) AS total_tokens,
                COALESCE(ROUND(AVG(latency_ms)), 0) AS avg_latency_ms,
                COALESCE(SUM(estimated_cost_usd), 0) AS total_cost_usd
         FROM ai_usage_logs"
    );
    $summary = $sumStmt->fetch() ?: [];

    $logStmt = $pdo->query(
        "SELECT id, user_id, submission_id, provider, model,
                prompt_tokens, completion_tokens, total_tokens,
                latency_ms, estimated_cost_usd, verdict, created_at
         FROM ai_usage_logs
         ORDER BY id DESC LIMIT 30"
    );
    $logs = $logStmt->fetchAll();
}

jsonResponse(200, [
    'summary' => [
        'total_calls' => (int)($summary['total_calls'] ?? 0),
        'total_prompt_tokens' => (int)($summary['total_prompt_tokens'] ?? 0),
        'total_completion_tokens' => (int)($summary['total_completion_tokens'] ?? 0),
        'total_tokens' => (int)($summary['total_tokens'] ?? 0),
        'avg_latency_ms' => (int)($summary['avg_latency_ms'] ?? 0),
        'total_cost_usd' => (float)($summary['total_cost_usd'] ?? 0),
    ],
    'logs' => $logs,
]);