<?php
declare(strict_types=1);

function estimateVisionCostUsd(string $model, int $promptTokens, int $completionTokens): float
{
    // Conservative per-1M-token rates for vision models
    $inputRatePerM  = str_contains(strtolower($model), 'scout') ? 0.11 : 0.25;
    $outputRatePerM = str_contains(strtolower($model), 'scout') ? 0.34 : 0.50;

    $cost = (($promptTokens / 1_000_000) * $inputRatePerM)
          + (($completionTokens / 1_000_000) * $outputRatePerM);

    return round($cost, 6);
}

function logAiUsage(
    PDO $pdo,
    ?int $userId,
    ?int $submissionId,
    string $provider,
    string $model,
    int $promptTokens,
    int $completionTokens,
    int $latencyMs,
    string $verdict
): void {
    $totalTokens = max(0, $promptTokens + $completionTokens);
    $costUsd = estimateVisionCostUsd($model, $promptTokens, $completionTokens);

    $stmt = $pdo->prepare(
        "INSERT INTO ai_usage_logs
            (user_id, submission_id, provider, model, prompt_tokens, completion_tokens, total_tokens, latency_ms, estimated_cost_usd, verdict)
         VALUES
            (:user_id, :submission_id, :provider, :model, :prompt_tokens, :completion_tokens, :total_tokens, :latency_ms, :estimated_cost_usd, :verdict)"
    );
    $stmt->execute([
        ':user_id' => $userId,
        ':submission_id' => $submissionId,
        ':provider' => $provider,
        ':model' => $model,
        ':prompt_tokens' => max(0, $promptTokens),
        ':completion_tokens' => max(0, $completionTokens),
        ':total_tokens' => $totalTokens,
        ':latency_ms' => max(0, $latencyMs),
        ':estimated_cost_usd' => $costUsd,
        ':verdict' => $verdict,
    ]);
}