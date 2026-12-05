<?php
declare(strict_types=1);

require_once __DIR__ . '/env_and_db.php';
require_once __DIR__ . '/metering.php';

function inspectImageMetadataHints(string $bytes, string $mimeType): array
{
    $hints = [];
    $lower = strtolower($bytes);

    foreach (['photoshop', 'adobe illustrator', 'canva', 'midjourney', 'dall-e', 'stable diffusion'] as $marker) {
        if (str_contains($lower, $marker)) {
            $hints[] = "Detected editing/AI metadata marker ({$marker}).";
        }
    }

    if (str_contains($mimeType, 'png') && strlen($bytes) < 4000) {
        $hints[] = "Very small PNG payload; verify it is a genuine physical result photo.";
    }

    return $hints;
}

function resolveCaBundlePath(): string
{
    $candidates = [
        dirname(__DIR__) . DIRECTORY_SEPARATOR . 'cacert.pem',
        getenv('CURL_CA_BUNDLE') ?: '',
        getenv('SSL_CERT_FILE') ?: '',
        dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . '.venv' . DIRECTORY_SEPARATOR . 'Lib' . DIRECTORY_SEPARATOR . 'site-packages' . DIRECTORY_SEPARATOR . 'certifi' . DIRECTORY_SEPARATOR . 'cacert.pem',
        'C:\Program Files\php-8.4.3-nts-Win32-vs17-x64\extras\ssl\cacert.pem',
    ];

    foreach ($candidates as $path) {
        if ($path !== '' && is_file($path) && filesize($path) > 10000) {
            return $path;
        }
    }

    return '';
}

function verifyQuestSubmissionWithVision(
    PDO $pdo,
    ?int $userId,
    ?int $submissionId,
    string $imageBytes,
    string $mimeType,
    string $questTitle,
    string $questDescription,
    string $verificationPrompt,
    string $antiCheatHints,
    bool $isDuplicateHash
): array {
    $startMs = (int)floor(microtime(true) * 1000);

    // Deterministic anti-cheat gate: block reused/duplicate image hashes immediately
    if ($isDuplicateHash) {
        $latencyMs = max(1, (int)floor(microtime(true) * 1000) - $startMs);
        logAiUsage($pdo, $userId, $submissionId, 'anti-cheat', 'hash-guard-v1', 0, 0, $latencyMs, 'failed');

        return [
            'passed' => false,
            'confidence' => 0.99,
            'is_fresh_photo' => false,
            'not_web_download' => false,
            'feedback_reason' => 'This photo matches a previously submitted image hash. Please take a brand-new photo of your completed quest today!',
            'model_used' => 'hash-guard-v1',
            'prompt_tokens' => 0,
            'completion_tokens' => 0,
            'latency_ms' => $latencyMs,
        ];
    }

    $metadataHints = inspectImageMetadataHints($imageBytes, $mimeType);
    $apiKey = envVal('GROQ_API_KEY', '');
    $model  = envVal('VISION_MODEL', 'qwen/qwen3.8-27b');

    // If no real Groq key is configured yet, return an explicit deterministic assessment so local testing still functions
    if ($apiKey === '' || str_starts_with($apiKey, 'YOUR_')) {
        $latencyMs = max(1, (int)floor(microtime(true) * 1000) - $startMs);
        $hasImage = strlen($imageBytes) > 200;
        $passed = $hasImage && count($metadataHints) === 0;
        $reason = $passed
            ? "Demo verification approved your submission for '{$questTitle}' (configure GROQ_API_KEY in .env for live multimodal vision scoring)."
            : ("Could not verify '{$questTitle}': " . implode(' ', $metadataHints));

        logAiUsage($pdo, $userId, $submissionId, 'groq-fallback', $model, 120, 45, $latencyMs, $passed ? 'passed' : 'failed');

        return [
            'passed' => $passed,
            'confidence' => $passed ? 0.80 : 0.75,
            'is_fresh_photo' => $passed,
            'not_web_download' => count($metadataHints) === 0,
            'feedback_reason' => $reason,
            'model_used' => $model . ' (fallback)',
            'prompt_tokens' => 120,
            'completion_tokens' => 45,
            'latency_ms' => $latencyMs,
        ];
    }

    $base64DataUri = 'data:' . $mimeType . ';base64,' . base64_encode($imageBytes);

    $systemPrompt = <<<SYS
You are QuestForge AI's strict, encouraging child-quest photo verifier.
Evaluate whether the submitted image genuinely fulfills the child's side quest AND looks like a real, fresh physical photo rather than a web download, stock photo, or screen capture.
Return ONLY valid JSON with exact keys:
{
  "passed": boolean,
  "confidence": number (0.0 to 1.0),
  "is_fresh_photo": boolean,
  "not_web_download": boolean,
  "feedback_reason": string (clear, kind, specific feedback for a kid explaining why it passed or what to fix on retry)
}
If not_web_download is false or the quest objective is not met, set "passed" to false.
SYS;

    $userText = "Quest: {$questTitle}\nInstructions: {$questDescription}\nVerification Rubric: {$verificationPrompt}\nAnti-Cheat Notes: {$antiCheatHints}";
    if (count($metadataHints) > 0) {
        $userText .= "\nFile Hints: " . implode(' ', $metadataHints);
    }

    $payload = [
        'model' => $model,
        'temperature' => 0.1,
        'max_tokens' => 300,
        'response_format' => ['type' => 'json_object'],
        'messages' => [
            ['role' => 'system', 'content' => $systemPrompt],
            [
                'role' => 'user',
                'content' => [
                    ['type' => 'text', 'text' => $userText],
                    ['type' => 'image_url', 'image_url' => ['url' => $base64DataUri]],
                ],
            ],
        ],
    ];

    $curlOpts = [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_SLASHES),
        CURLOPT_TIMEOUT => 35,
    ];

    $caBundle = resolveCaBundlePath();
    if ($caBundle !== '') {
        $curlOpts[CURLOPT_CAINFO] = $caBundle;
    }

    $ch = curl_init('https://api.groq.com/openai/v1/chat/completions');
    curl_setopt_array($ch, $curlOpts);

    $rawResp = curl_exec($ch);
    $curlErr = curl_error($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    $latencyMs = max(1, (int)floor(microtime(true) * 1000) - $startMs);

    if ($rawResp === false || $httpCode < 200 || $httpCode >= 300) {
        logAiUsage($pdo, $userId, $submissionId, 'groq', $model, 0, 0, $latencyMs, 'error');
        return [
            'passed' => false,
            'confidence' => 0.0,
            'is_fresh_photo' => false,
            'not_web_download' => false,
            'feedback_reason' => 'Vision check temporarily unavailable (' . ($curlErr !== '' ? $curlErr : "HTTP {$httpCode}") . '). Please try again.',
            'model_used' => $model,
            'prompt_tokens' => 0,
            'completion_tokens' => 0,
            'latency_ms' => $latencyMs,
        ];
    }

    $decoded = json_decode($rawResp, true);
    $pTokens = (int)($decoded['usage']['prompt_tokens'] ?? 0);
    $cTokens = (int)($decoded['usage']['completion_tokens'] ?? 0);
    $content = (string)($decoded['choices'][0]['message']['content'] ?? '{}');

    $parsed = json_decode($content, true);
    if (!is_array($parsed)) {
        preg_match('/\{.*\}/s', $content, $m);
        $parsed = isset($m[0]) ? json_decode($m[0], true) : [];
    }

    $notWeb = (bool)($parsed['not_web_download'] ?? true);
    $isFresh = (bool)($parsed['is_fresh_photo'] ?? true);
    $rawPassed = (bool)($parsed['passed'] ?? false);
    $passed = $rawPassed && $notWeb && $isFresh;

    $confidence = max(0.0, min(1.0, (float)($parsed['confidence'] ?? ($passed ? 0.85 : 0.65))));
    $feedback = trim((string)($parsed['feedback_reason'] ?? ''));
    if ($feedback === '') {
        $feedback = $passed
            ? 'Awesome job! Your photo shows your completed quest clearly.'
            : 'Not quite there yet—make sure your completed quest is clearly visible in a fresh photo and try once more.';
    }

    logAiUsage($pdo, $userId, $submissionId, 'groq', $model, $pTokens, $cTokens, $latencyMs, $passed ? 'passed' : 'failed');

    return [
        'passed' => $passed,
        'confidence' => $confidence,
        'is_fresh_photo' => $isFresh,
        'not_web_download' => $notWeb,
        'feedback_reason' => $feedback,
        'model_used' => $model,
        'prompt_tokens' => $pTokens,
        'completion_tokens' => $cTokens,
        'latency_ms' => $latencyMs,
    ];
}