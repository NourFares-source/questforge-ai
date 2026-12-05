<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/env_and_db.php';
require_once __DIR__ . '/../lib/curfew.php';

applyCorsAndJsonHeaders();

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$input = ($method === 'POST') ? readJsonBody() : [];
$clock = getEffectiveClock($input);
$pdo = getDb();

if ($method === 'GET') {
    $userId = (int)($_GET['user_id'] ?? ($_SERVER['HTTP_X_USER_ID'] ?? 0));
    if ($userId <= 0) {
        jsonResponse(400, ['error' => 'user_id is required']);
    }

    $user = syncUserStreakForClock($pdo, $userId, $clock['date']);
    if (!$user) {
        jsonResponse(404, ['error' => 'User not found']);
    }

    if (!$clock['is_within_curfew']) {
        jsonResponse(200, [
            'user' => $user,
            'clock' => $clock,
            'quests' => [],
            'curfew_locked' => true,
        ]);
    }

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare(
            "SELECT dq.id AS daily_quest_id, dq.slot_number, dq.status, dq.attempts_used, dq.points_awarded,
                    qc.id AS quest_id, qc.title, qc.description, qc.category, qc.points, qc.verification_prompt
             FROM daily_quests dq
             JOIN quest_catalog qc ON qc.id = dq.quest_id
             WHERE dq.user_id = :uid AND dq.quest_date = :qdate
             ORDER BY dq.slot_number ASC"
        );
        $stmt->execute([':uid' => $userId, ':qdate' => $clock['date']]);
        $existing = $stmt->fetchAll();

        if (count($existing) < 2) {
            $usedQuestIds = array_map(static fn(array $r): int => (int)$r['quest_id'], $existing);
            $usedSlots    = array_map(static fn(array $r): int => (int)$r['slot_number'], $existing);
            $needed = 2 - count($existing);

            $sql = "SELECT id FROM quest_catalog WHERE is_active = 1";
            $params = [];
            if (count($usedQuestIds) > 0) {
                $placeholders = implode(',', array_fill(0, count($usedQuestIds), '?'));
                $sql .= " AND id NOT IN ({$placeholders})";
                foreach ($usedQuestIds as $qid) {
                    $params[] = $qid;
                }
            }
            $sql .= " ORDER BY RAND() LIMIT " . (int)$needed;

            $pickStmt = $pdo->prepare($sql);
            $pickStmt->execute($params);
            $picks = $pickStmt->fetchAll();

            $freeSlots = array_values(array_diff([1, 2], $usedSlots));
            $countToInsert = min(count($picks), count($freeSlots));

            $ins = $pdo->prepare(
                "INSERT INTO daily_quests (user_id, quest_id, quest_date, slot_number, status)
                 VALUES (:uid, :qid, :qdate, :slot, 'assigned')"
            );
            for ($i = 0; $i < $countToInsert; $i++) {
                $ins->execute([
                    ':uid' => $userId,
                    ':qid' => (int)$picks[$i]['id'],
                    ':qdate' => $clock['date'],
                    ':slot' => (int)$freeSlots[$i],
                ]);
            }

            $stmt->execute([':uid' => $userId, ':qdate' => $clock['date']]);
            $existing = $stmt->fetchAll();
        }

        // Attach latest submission feedback for each daily quest
        $subStmt = $pdo->prepare(
            "SELECT attempt_number, verdict, is_duplicate_hash, confidence, feedback_reason, created_at
             FROM quest_submissions
             WHERE daily_quest_id = :dqid
             ORDER BY id DESC LIMIT 1"
        );
        foreach ($existing as &$q) {
            $q['daily_quest_id'] = (int)$q['daily_quest_id'];
            $q['slot_number'] = (int)$q['slot_number'];
            $q['attempts_used'] = (int)$q['attempts_used'];
            $q['attempts_remaining'] = max(0, 2 - (int)$q['attempts_used']);
            $q['points'] = (int)$q['points'];
            $q['points_awarded'] = (int)$q['points_awarded'];

            $subStmt->execute([':dqid' => $q['daily_quest_id']]);
            $q['last_submission'] = $subStmt->fetch() ?: null;
        }
        unset($q);

        $pdo->commit();

        jsonResponse(200, [
            'user' => $user,
            'clock' => $clock,
            'quests' => $existing,
            'curfew_locked' => false,
        ]);
    } catch (Throwable $e) {
        $pdo->rollBack();
        jsonResponse(500, ['error' => 'Failed to load daily quests', 'detail' => $e->getMessage()]);
    }
}

if ($method === 'POST') {
    enforceCurfewOr403($clock);

    $action = strtolower(trim((string)($input['action'] ?? 'accept')));
    $userId = (int)($input['user_id'] ?? 0);
    $dailyQuestId = (int)($input['daily_quest_id'] ?? 0);

    if ($userId <= 0 || $dailyQuestId <= 0) {
        jsonResponse(400, ['error' => 'user_id and daily_quest_id are required']);
    }

    if ($action === 'accept') {
        $find = $pdo->prepare("SELECT id, status FROM daily_quests WHERE id = :dqid AND user_id = :uid LIMIT 1");
        $find->execute([':dqid' => $dailyQuestId, ':uid' => $userId]);
        $row = $find->fetch();

        if (!$row) {
            jsonResponse(404, ['error' => 'Daily quest not found for this user']);
        }
        if ($row['status'] !== 'assigned') {
            jsonResponse(409, ['error' => "Cannot accept quest from status '{$row['status']}'"]);
        }

        $upd = $pdo->prepare("UPDATE daily_quests SET status = 'accepted', accepted_at = NOW() WHERE id = :dqid");
        $upd->execute([':dqid' => $dailyQuestId]);

        jsonResponse(200, [
            'message' => 'Quest accepted! Go complete it and upload a photo of your result.',
            'daily_quest_id' => $dailyQuestId,
            'status' => 'accepted',
            'clock' => $clock,
        ]);
    }

    jsonResponse(400, ['error' => 'Unsupported action']);
}

jsonResponse(405, ['error' => 'Method not allowed']);