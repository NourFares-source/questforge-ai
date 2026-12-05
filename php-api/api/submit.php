<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/env_and_db.php';
require_once __DIR__ . '/../lib/curfew.php';
require_once __DIR__ . '/../lib/vision_verifier.php';

applyCorsAndJsonHeaders();

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    jsonResponse(405, ['error' => 'Method not allowed']);
}

$isMultipart = str_contains(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data');
$body = $isMultipart ? $_POST : readJsonBody();
$clock = getEffectiveClock($body);
enforceCurfewOr403($clock);

$userId = (int)($body['user_id'] ?? 0);
$dailyQuestId = (int)($body['daily_quest_id'] ?? 0);

if ($userId <= 0 || $dailyQuestId <= 0) {
    jsonResponse(400, ['error' => 'user_id and daily_quest_id are required.']);
}

$imageBytes = '';
$mimeType = 'image/jpeg';
$ext = 'jpg';

if ($isMultipart && isset($_FILES['photo']) && is_array($_FILES['photo']) && ($_FILES['photo']['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_OK) {
    $tmpPath = (string)$_FILES['photo']['tmp_name'];
    $rawRead = file_get_contents($tmpPath);
    if ($rawRead === false || $rawRead === '') {
        jsonResponse(400, ['error' => 'Could not read uploaded photo file.']);
    }
    $imageBytes = $rawRead;
    $imgInfo = @getimagesizefromstring($imageBytes);
    if (is_array($imgInfo) && !empty($imgInfo['mime']) && str_starts_with((string)$imgInfo['mime'], 'image/')) {
        $mimeType = strtolower((string)$imgInfo['mime']);
    } elseif (!empty($_FILES['photo']['type']) && str_starts_with((string)$_FILES['photo']['type'], 'image/')) {
        $mimeType = strtolower((string)$_FILES['photo']['type']);
    }
} elseif (!empty($body['image_base64'])) {
    $b64 = (string)$body['image_base64'];
    if (preg_match('/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s', $b64, $matches)) {
        $mimeType = strtolower($matches[1]);
        $b64 = $matches[2];
    } elseif (!empty($body['mime_type']) && str_starts_with((string)$body['mime_type'], 'image/')) {
        $mimeType = strtolower((string)$body['mime_type']);
    }
    $decoded = base64_decode($b64, true);
    if ($decoded === false || $decoded === '') {
        jsonResponse(400, ['error' => 'Invalid base64 image payload.']);
    }
    $imageBytes = $decoded;
} else {
    jsonResponse(400, ['error' => 'Please attach a photo (multipart field "photo" or JSON "image_base64").']);
}

if (strlen($imageBytes) > 8 * 1024 * 1024) {
    jsonResponse(413, ['error' => 'Image exceeds 8MB limit.']);
}

$extMap = [
    'image/jpeg' => 'jpg',
    'image/png'  => 'png',
    'image/webp' => 'webp',
    'image/gif'  => 'gif',
];
$ext = $extMap[$mimeType] ?? 'jpg';

$pdo = getDb();

$dqStmt = $pdo->prepare(
    "SELECT dq.id, dq.user_id, dq.quest_date, dq.status, dq.attempts_used,
            qc.title, qc.description, qc.points, qc.verification_prompt, qc.anti_cheat_hints
     FROM daily_quests dq
     JOIN quest_catalog qc ON qc.id = dq.quest_id
     WHERE dq.id = :dqid AND dq.user_id = :uid LIMIT 1"
);
$dqStmt->execute([':dqid' => $dailyQuestId, ':uid' => $userId]);
$dq = $dqStmt->fetch();

if (!$dq) {
    jsonResponse(404, ['error' => 'Daily quest not found for this user.']);
}

if (!in_array($dq['status'], ['accepted', 'retry_pending'], true)) {
    jsonResponse(409, ['error' => "Cannot submit photo when quest status is '{$dq['status']}'."]);
}

$attemptsUsed = (int)$dq['attempts_used'];
if ($attemptsUsed >= 2) {
    jsonResponse(409, ['error' => 'Maximum 2 attempts already used for this quest.']);
}
$attemptNumber = $attemptsUsed + 1;

$imageHash = hash('sha256', $imageBytes);

// Check if this exact image hash has already been submitted before
$hashStmt = $pdo->prepare("SELECT id FROM quest_submissions WHERE image_hash = :h LIMIT 1");
$hashStmt->execute([':h' => $imageHash]);
$isDuplicateHash = (bool)$hashStmt->fetch();

$uploadDir = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'uploads';
if (!is_dir($uploadDir)) {
    mkdir($uploadDir, 0775, true);
}
$fileName = "u{$userId}_dq{$dailyQuestId}_a{$attemptNumber}_" . substr($imageHash, 0, 12) . ".{$ext}";
$diskPath = $uploadDir . DIRECTORY_SEPARATOR . $fileName;
file_put_contents($diskPath, $imageBytes);
$relPath = "uploads/{$fileName}";

// Insert initial submission record so we have submission_id for usage logging
$insSub = $pdo->prepare(
    "INSERT INTO quest_submissions
        (daily_quest_id, user_id, attempt_number, image_hash, image_path, mime_type, file_size_bytes, verdict, is_duplicate_hash, confidence, feedback_reason)
     VALUES
        (:dqid, :uid, :attempt, :hash, :ipath, :mime, :fsize, 'failed', :dup, 0.000, 'Pending evaluation')"
);
$insSub->execute([
    ':dqid' => $dailyQuestId,
    ':uid' => $userId,
    ':attempt' => $attemptNumber,
    ':hash' => $imageHash,
    ':ipath' => $relPath,
    ':mime' => $mimeType,
    ':fsize' => strlen($imageBytes),
    ':dup' => $isDuplicateHash ? 1 : 0,
]);
$submissionId = (int)$pdo->lastInsertId();

$eval = verifyQuestSubmissionWithVision(
    $pdo,
    $userId,
    $submissionId,
    $imageBytes,
    $mimeType,
    (string)$dq['title'],
    (string)$dq['description'],
    (string)$dq['verification_prompt'],
    (string)$dq['anti_cheat_hints'],
    $isDuplicateHash
);

$passed = (bool)$eval['passed'];
$verdictStr = $passed ? 'passed' : 'failed';
$feedbackReason = (string)$eval['feedback_reason'];
$confidence = (float)$eval['confidence'];

$pdo->beginTransaction();
try {
    $updSub = $pdo->prepare(
        "UPDATE quest_submissions
         SET verdict = :verdict, confidence = :conf, feedback_reason = :reason
         WHERE id = :sid"
    );
    $updSub->execute([
        ':verdict' => $verdictStr,
        ':conf' => $confidence,
        ':reason' => $feedbackReason,
        ':sid' => $submissionId,
    ]);

    $pointsAwarded = 0;
    if ($passed) {
        $newStatus = 'passed';
        $pointsAwarded = (int)$dq['points'];

        $updDq = $pdo->prepare(
            "UPDATE daily_quests
             SET status = 'passed', attempts_used = :att, points_awarded = :pts, completed_at = NOW()
             WHERE id = :dqid"
        );
        $updDq->execute([
            ':att' => $attemptNumber,
            ':pts' => $pointsAwarded,
            ':dqid' => $dailyQuestId,
        ]);

        // Lock user row and update score + daily streak (at least 1 quest completed during 7 AM - 6 PM)
        $uStmt = $pdo->prepare(
            "SELECT total_score, current_streak, longest_streak, last_completed_date
             FROM users WHERE id = :uid FOR UPDATE"
        );
        $uStmt->execute([':uid' => $userId]);
        $uRow = $uStmt->fetch();

        $score = (int)$uRow['total_score'] + $pointsAwarded;
        $streak = (int)$uRow['current_streak'];
        $longest = (int)$uRow['longest_streak'];
        $lastDate = $uRow['last_completed_date'];
        $questDate = (string)$dq['quest_date'];
        $yesterday = (new DateTimeImmutable($questDate))->modify('-1 day')->format('Y-m-d');

        if ($lastDate === $questDate) {
            $streak = max(1, $streak);
        } elseif ($lastDate === $yesterday) {
            $streak += 1;
        } else {
            $streak = 1;
        }
        $longest = max($longest, $streak);

        $updUser = $pdo->prepare(
            "UPDATE users
             SET total_score = :score, current_streak = :streak, longest_streak = :longest, last_completed_date = :ldate
             WHERE id = :uid"
        );
        $updUser->execute([
            ':score' => $score,
            ':streak' => $streak,
            ':longest' => $longest,
            ':ldate' => $questDate,
            ':uid' => $userId,
        ]);
    } else {
        $newStatus = ($attemptNumber === 1) ? 'retry_pending' : 'failed_final';
        $updDq = $pdo->prepare(
            "UPDATE daily_quests
             SET status = :st, attempts_used = :att, points_awarded = 0
             WHERE id = :dqid"
        );
        $updDq->execute([
            ':st' => $newStatus,
            ':att' => $attemptNumber,
            ':dqid' => $dailyQuestId,
        ]);
    }

    $pdo->commit();
} catch (Throwable $e) {
    $pdo->rollBack();
    jsonResponse(500, ['error' => 'Failed to persist verification outcome', 'detail' => $e->getMessage()]);
}

$updatedUser = syncUserStreakForClock($pdo, $userId, $clock['date']);

jsonResponse(200, [
    'submission_id' => $submissionId,
    'daily_quest_id' => $dailyQuestId,
    'attempt_number' => $attemptNumber,
    'max_attempts' => 2,
    'retries_remaining' => ($newStatus === 'retry_pending') ? 1 : 0,
    'verdict' => $verdictStr,
    'status' => $newStatus,
    'is_duplicate_hash' => $isDuplicateHash,
    'image_hash' => $imageHash,
    'points_awarded' => $pointsAwarded,
    'feedback_reason' => $feedbackReason,
    'confidence' => $confidence,
    'vision_meta' => [
        'model_used' => $eval['model_used'],
        'prompt_tokens' => $eval['prompt_tokens'],
        'completion_tokens' => $eval['completion_tokens'],
        'latency_ms' => $eval['latency_ms'],
    ],
    'user' => $updatedUser,
    'clock' => $clock,
]);