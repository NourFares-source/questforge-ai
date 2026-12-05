CREATE DATABASE IF NOT EXISTS questforge_ai
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE questforge_ai;

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS ai_usage_logs;
DROP TABLE IF EXISTS quest_submissions;
DROP TABLE IF EXISTS daily_quests;
DROP TABLE IF EXISTS quest_catalog;
DROP TABLE IF EXISTS users;

SET FOREIGN_KEY_CHECKS = 1;

-- 1. Players / Kids Accounts & Streak State
CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(50) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  age_group ENUM('6-8', '9-11', '12-14') NOT NULL DEFAULT '9-11',
  avatar_emoji VARCHAR(16) NOT NULL DEFAULT '🦊',
  total_score INT UNSIGNED NOT NULL DEFAULT 0,
  current_streak INT UNSIGNED NOT NULL DEFAULT 0,
  longest_streak INT UNSIGNED NOT NULL DEFAULT 0,
  last_completed_date DATE NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  KEY idx_users_leaderboard (total_score DESC, current_streak DESC, id ASC),
  KEY idx_users_streak_date (last_completed_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Reusable Real-World Side Quest Catalog
CREATE TABLE quest_catalog (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title VARCHAR(120) NOT NULL,
  description TEXT NOT NULL,
  category ENUM('drawing', 'tidy', 'active', 'nature', 'reading', 'creative') NOT NULL,
  points INT UNSIGNED NOT NULL DEFAULT 50,
  min_age TINYINT UNSIGNED NOT NULL DEFAULT 6,
  max_age TINYINT UNSIGNED NOT NULL DEFAULT 14,
  verification_prompt TEXT NOT NULL,
  anti_cheat_hints TEXT NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_catalog_age_active (is_active, min_age, max_age)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Daily Side Quests Assigned to Each User (Max 2 per Day)
CREATE TABLE daily_quests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  quest_id BIGINT UNSIGNED NOT NULL,
  quest_date DATE NOT NULL,
  slot_number TINYINT UNSIGNED NOT NULL,
  status ENUM('assigned', 'accepted', 'retry_pending', 'passed', 'failed_final') NOT NULL DEFAULT 'assigned',
  attempts_used TINYINT UNSIGNED NOT NULL DEFAULT 0,
  points_awarded INT UNSIGNED NOT NULL DEFAULT 0,
  accepted_at DATETIME NULL DEFAULT NULL,
  completed_at DATETIME NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_daily_user_date_slot (user_id, quest_date, slot_number),
  KEY idx_daily_user_date (user_id, quest_date),
  KEY idx_daily_status (status),
  CONSTRAINT fk_daily_quests_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_daily_quests_catalog FOREIGN KEY (quest_id) REFERENCES quest_catalog (id) ON DELETE RESTRICT,
  CONSTRAINT chk_daily_slot CHECK (slot_number IN (1, 2)),
  CONSTRAINT chk_daily_attempts CHECK (attempts_used <= 2)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Photo Submissions & Anti-Cheat / Vision Assessment History
CREATE TABLE quest_submissions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  daily_quest_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  attempt_number TINYINT UNSIGNED NOT NULL,
  image_hash CHAR(64) NOT NULL,
  image_path VARCHAR(255) NOT NULL,
  mime_type VARCHAR(64) NOT NULL DEFAULT 'image/jpeg',
  file_size_bytes INT UNSIGNED NOT NULL DEFAULT 0,
  verdict ENUM('passed', 'failed') NOT NULL,
  is_duplicate_hash TINYINT(1) NOT NULL DEFAULT 0,
  confidence DECIMAL(4,3) NOT NULL DEFAULT 0.000,
  feedback_reason TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_submissions_daily_quest (daily_quest_id),
  KEY idx_submissions_user_hash (user_id, image_hash),
  KEY idx_submissions_hash (image_hash),
  CONSTRAINT fk_submissions_daily_quest FOREIGN KEY (daily_quest_id) REFERENCES daily_quests (id) ON DELETE CASCADE,
  CONSTRAINT fk_submissions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_submission_attempt CHECK (attempt_number IN (1, 2))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Token Metering & Vision LLM Usage Logs
CREATE TABLE ai_usage_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NULL DEFAULT NULL,
  submission_id BIGINT UNSIGNED NULL DEFAULT NULL,
  provider VARCHAR(40) NOT NULL DEFAULT 'groq',
  model VARCHAR(120) NOT NULL,
  prompt_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  completion_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  total_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  latency_ms INT UNSIGNED NOT NULL DEFAULT 0,
  estimated_cost_usd DECIMAL(10,6) NOT NULL DEFAULT 0.000000,
  verdict VARCHAR(32) NOT NULL DEFAULT 'unknown',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_usage_user_created (user_id, created_at),
  KEY idx_usage_model (model),
  CONSTRAINT fk_usage_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_usage_submission FOREIGN KEY (submission_id) REFERENCES quest_submissions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed Quest Catalog (Real-World Offline Quests for Kids)
INSERT INTO quest_catalog (title, description, category, points, min_age, max_age, verification_prompt, anti_cheat_hints) VALUES
('Draw a Whiskered Cat', 'Grab paper and pencils or crayons and draw a cat with whiskers, pointy ears, and a tail. Snap a fresh photo of your drawing.', 'drawing', 60, 6, 14,
 'Verify the image shows a hand-drawn or physical cat illustration with recognizable cat features (ears/whiskers/body).',
 'Reject stock photos, polished digital art downloaded from the web, screenshots with UI chrome, or blank/unrelated objects.'),
('Tidy Desk & Bookshelf', 'Pick up stray items, align your books neatly, and clear clutter on your desk or study table. Take a photo of the finished tidy spot.', 'tidy', 70, 7, 14,
 'Verify the image shows a neat, organized desk, table, or bookshelf with items arranged cleanly.',
 'Reject heavily cluttered rooms, stock interior photos, or identical pre-cleanup photos.'),
('Paper Airplane Hangar', 'Fold a paper airplane using real paper and place it on the floor or table beside a ruler/step mark after a test flight. Take a photo of your plane.', 'creative', 50, 6, 14,
 'Verify the image shows a folded paper airplane in a real physical room or floor/table setting.',
 'Reject downloaded diagrams, stock aviation photos, or non-paper objects.'),
('Leaf & Nature Discovery', 'Step outside (balcony, yard, or park) and find two different leaves or natural items. Lay them out on a real surface and take a photo.', 'nature', 55, 6, 14,
 'Verify the image shows real physical leaves or natural outdoor items on a real surface.',
 'Reject textbook diagrams, stock nature wallpapers, or screen photos.'),
('Reading Corner Setup', 'Pick a physical book you are reading today, place a bookmark or notepad beside it on a table/bed, and take a photo of your reading spot.', 'reading', 50, 6, 14,
 'Verify the image shows a physical book and reading setup in a real environment.',
 'Reject e-book screenshots, stock book cover photos, or unrelated scenes.'),
('Origami & Craft Creation', 'Make a simple paper boat, fortune teller, or paper craft and take a fresh photo of what you built.', 'creative', 65, 8, 14,
 'Verify the image shows a physical paper craft or handmade creation in a real setting.',
 'Reject store-bought toys unrelated to paper craft or downloaded craft templates.'),
('Snack & Water Station', 'Pour a glass of water and arrange a healthy fruit or snack on a plate or counter. Take a photo before enjoying it.', 'active', 45, 6, 14,
 'Verify the image shows a glass/cup of water and fruit or snack arranged on a real surface.',
 'Reject stock food photography, soda cans/junk food if fruit/water was requested, or screenshots.'),
('Color Hunt Rainbow', 'Find three real household objects in three different colors (e.g., red cup, green book, yellow toy) and line them up for a photo.', 'creative', 55, 6, 12,
 'Verify the image shows multiple distinct physical household objects lined up together.',
 'Reject color-wheel graphics, screenshots, or stock images.');

-- Seed Leaderboard Players (Password for all seeded accounts: QuestPass123!)
INSERT INTO users (username, password_hash, display_name, age_group, avatar_emoji, total_score, current_streak, longest_streak, last_completed_date) VALUES
('leo_explorer', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Leo', '9-11', '🦁', 1420, 14, 18, CURDATE()),
('maya_sketch', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Maya', '9-11', '🎨', 1290, 11, 14, CURDATE()),
('ziad_builder', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Ziad', '12-14', '🚀', 1150, 9, 12, CURDATE()),
('lina_botanist', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Lina', '6-8', '🌿', 980, 7, 9, CURDATE()),
('karim_quest', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Karim', '9-11', '🐉', 840, 5, 8, CURDATE()),
('sara_reader', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Sara', '12-14', '📚', 760, 4, 7, CURDATE()),
('adam_tidy', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Adam', '6-8', '🐼', 620, 3, 5, CURDATE()),
('noor_spark', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'Noor', '9-11', '⚡', 510, 2, 6, CURDATE());