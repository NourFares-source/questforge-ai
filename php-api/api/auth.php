<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/env_and_db.php';
require_once __DIR__ . '/../lib/curfew.php';

applyCorsAndJsonHeaders();

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    jsonResponse(405, ['error' => 'Method not allowed']);
}

$input = readJsonBody();
$action = strtolower(trim((string)($input['action'] ?? 'login')));
$username = strtolower(trim((string)($input['username'] ?? '')));
$password = (string)($input['password'] ?? '');

if ($username === '' || $password === '') {
    jsonResponse(400, ['error' => 'Username and password are required.']);
}

$pdo = getDb();
$clock = getEffectiveClock($input);

if ($action === 'register') {
    if (!preg_match('/^[a-z0-9_]{3,30}$/', $username)) {
        jsonResponse(400, ['error' => 'Username must be 3-30 lowercase letters, numbers, or underscores.']);
    }
    if (strlen($password) < 6) {
        jsonResponse(400, ['error' => 'Password must be at least 6 characters.']);
    }

    $displayName = trim((string)($input['display_name'] ?? $username));
    if ($displayName === '') {
        $displayName = $username;
    }
    $displayName = mb_substr($displayName, 0, 80);

    $ageGroup = (string)($input['age_group'] ?? '9-11');
    if (!in_array($ageGroup, ['6-8', '9-11', '12-14'], true)) {
        $ageGroup = '9-11';
    }

    $avatarEmoji = trim((string)($input['avatar_emoji'] ?? '🦊'));
    if ($avatarEmoji === '' || mb_strlen($avatarEmoji) > 8) {
        $avatarEmoji = '🦊';
    }

    $check = $pdo->prepare("SELECT id FROM users WHERE username = :username LIMIT 1");
    $check->execute([':username' => $username]);
    if ($check->fetch()) {
        jsonResponse(409, ['error' => 'That username is already taken. Try logging in or picking another.']);
    }

    $hash = password_hash($password, PASSWORD_BCRYPT);
    $ins = $pdo->prepare(
        "INSERT INTO users (username, password_hash, display_name, age_group, avatar_emoji, total_score, current_streak, longest_streak)
         VALUES (:username, :password_hash, :display_name, :age_group, :avatar_emoji, 0, 0, 0)"
    );
    $ins->execute([
        ':username' => $username,
        ':password_hash' => $hash,
        ':display_name' => $displayName,
        ':age_group' => $ageGroup,
        ':avatar_emoji' => $avatarEmoji,
    ]);

    $newId = (int)$pdo->lastInsertId();
    $user = syncUserStreakForClock($pdo, $newId, $clock['date']);

    jsonResponse(201, [
        'message' => 'Account created! Welcome to QuestForge AI.',
        'user' => $user,
        'clock' => $clock,
    ]);
}

// Default: login
$stmt = $pdo->prepare("SELECT id, password_hash FROM users WHERE username = :username LIMIT 1");
$stmt->execute([':username' => $username]);
$row = $stmt->fetch();

if (!$row || !password_verify($password, (string)$row['password_hash'])) {
    jsonResponse(401, ['error' => 'Invalid username or password.']);
}

$user = syncUserStreakForClock($pdo, (int)$row['id'], $clock['date']);

jsonResponse(200, [
    'message' => 'Logged in successfully.',
    'user' => $user,
    'clock' => $clock,
]);