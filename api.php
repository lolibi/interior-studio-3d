<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-Admin-Password, Authorization');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

const ADMIN_PASSWORD = 'StudioAdmin1912!';

const DB_HOST = 'localhost';
const DB_NAME = 'sndsoftt_studio3d';
const DB_USER = 'sndsoftt_studio3d';
const DB_PASS = 'NqmaParola1912';
const DB_CHARSET = 'utf8mb4';

function sendJson(array $payload, int $statusCode = 200): never {
    http_response_code($statusCode);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function getBaseUrl(): string {
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443)
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https');
    $scheme = $isHttps ? 'https' : 'http';
    $host = $_SERVER['HTTP_HOST'] ?? 'studio.glb3d.com';
    $scriptDir = rtrim(str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api.php'))), '/');
    return $scheme . '://' . $host . ($scriptDir === '' ? '' : $scriptDir);
}

function getDbConnection(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $dsn = sprintf(
        'mysql:host=%s;dbname=%s;charset=%s',
        DB_HOST,
        DB_NAME,
        DB_CHARSET
    );

    $pdo = new PDO($dsn, DB_USER, DB_PASS, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);

    return $pdo;
}

function columnExists(PDO $pdo, string $table, string $column): bool {
    $stmt = $pdo->prepare(
        'SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :tbl AND COLUMN_NAME = :col'
    );
    $stmt->execute([
        ':db' => DB_NAME,
        ':tbl' => $table,
        ':col' => $column,
    ]);
    return (int)$stmt->fetchColumn() > 0;
}

function slugifyCategory(string $value): string {
    $slug = strtolower(trim($value));
    $slug = preg_replace('/[^a-z0-9_-]+/', '-', $slug) ?? '';
    $slug = trim($slug, '-_');
    if ($slug === '') {
        $slug = 'cat_' . substr(md5($value . microtime()), 0, 8);
    }
    return substr($slug, 0, 60);
}

function decodeTags(?string $raw): array {
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) return [];
    $out = [];
    foreach ($decoded as $item) {
        $s = trim((string)$item);
        if ($s !== '') $out[] = $s;
    }
    return array_values(array_unique($out));
}

function encodeTags(mixed $value): string {
    if (is_array($value)) {
        $parts = array_map(static fn($v) => trim((string)$v), $value);
    } else {
        $parts = array_map('trim', explode(',', (string)($value ?? '')));
    }
    $clean = array_values(array_unique(array_filter($parts, static fn($p) => $p !== '')));
    return json_encode($clean, JSON_UNESCAPED_UNICODE);
}

function decodeMaterialSlots(?string $raw): array {
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) return [];
    $out = [];
    foreach ($decoded as $item) {
        if (is_string($item)) {
            $s = trim($item);
            if ($s !== '' && !in_array($s, $out, true)) {
                $out[] = $s;
            }
        }
    }
    return $out;
}

function encodeMaterialSlots(mixed $value): ?string {
    if ($value === null || $value === '') {
        return null;
    }
    if (is_string($value)) {
        $decoded = json_decode($value, true);
        if (json_last_error() === JSON_ERROR_NONE) {
            $value = $decoded;
        } else {
            $value = explode(',', $value);
        }
    }
    if (!is_array($value)) {
        return null;
    }
    $clean = [];
    foreach ($value as $item) {
        if (is_string($item)) {
            $s = trim($item);
            if ($s !== '' && !in_array($s, $clean, true)) {
                $clean[] = $s;
            }
        }
    }
    return count($clean) > 0 ? json_encode($clean, JSON_UNESCAPED_UNICODE) : null;
}

function decodeMaterialSlotLabels(?string $raw): array {
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) return [];
    $out = [];
    foreach ($decoded as $key => $val) {
        if (!is_string($key) || !is_string($val)) continue;
        $k = trim($key);
        $v = trim($val);
        if ($k !== '' && $v !== '') {
            $out[$k] = $v;
        }
    }
    return $out;
}

function encodeMaterialSlotLabels(mixed $value): ?string {
    if ($value === null || $value === '') {
        return null;
    }
    if (is_string($value)) {
        $decoded = json_decode($value, true);
        if (json_last_error() !== JSON_ERROR_NONE || !is_array($decoded)) {
            return null;
        }
        $value = $decoded;
    }
    if (!is_array($value)) {
        return null;
    }
    $clean = [];
    foreach ($value as $key => $val) {
        if (!is_string($key) || (!is_string($val) && !is_numeric($val))) continue;
        $k = trim($key);
        $v = trim((string)$val);
        if ($k !== '' && $v !== '') {
            $clean[$k] = $v;
        }
    }
    return count($clean) > 0 ? json_encode($clean, JSON_UNESCAPED_UNICODE) : null;
}

function getDefaultPlanConfig(): array {
    return [
        'free' => [
            'label' => 'Безплатен (Free)',
            'maxProjects' => 2,
            'allowPremiumCatalog' => false,
            'allowParametricGenerators' => false,
            'allowBomExport' => false,
            'allowTeams' => false,
            'monthlyAiCredits' => 0,
        ],
        'plan_1' => [
            'label' => 'Ниво 1 — Старт',
            'maxProjects' => 5,
            'allowPremiumCatalog' => false,
            'allowParametricGenerators' => true,
            'allowBomExport' => true,
            'allowTeams' => false,
            'monthlyAiCredits' => 50,
        ],
        'plan_2' => [
            'label' => 'Ниво 2 — Стандарт',
            'maxProjects' => 15,
            'allowPremiumCatalog' => true,
            'allowParametricGenerators' => true,
            'allowBomExport' => true,
            'allowTeams' => false,
            'monthlyAiCredits' => 150,
        ],
        'plan_3' => [
            'label' => 'Ниво 3 — Професионал',
            'maxProjects' => 100,
            'allowPremiumCatalog' => true,
            'allowParametricGenerators' => true,
            'allowBomExport' => true,
            'allowTeams' => false,
            'monthlyAiCredits' => 500,
        ],
        'plan_4' => [
            'label' => 'Ниво 4 — Агенция / Екипи',
            'maxProjects' => 500,
            'allowPremiumCatalog' => true,
            'allowParametricGenerators' => true,
            'allowBomExport' => true,
            'allowTeams' => true,
            'monthlyAiCredits' => 2000,
        ],
    ];
}

function seedDefaultCategories(PDO $pdo): void {
    $modelDefaults = [
        ['sofas', 'Дивани', 10, 0],
        ['armchairs', 'Фотьойли', 20, 0],
        ['chairs', 'Столове', 30, 0],
        ['tables', 'Маси', 40, 0],
        ['beds', 'Легла', 50, 0],
        ['wardrobes', 'Гардероби и шкафове', 60, 1],
        ['kitchen', 'Кухня', 70, 1],
        ['lighting', 'Осветление', 80, 0],
        ['electrical', 'Контакти и ключове', 85, 1],
        ['bathroom', 'Баня', 90, 1],
        ['decor', 'Декор', 100, 1],
        ['doors', 'Врати', 110, 1],
        ['windows', 'Прозорци', 120, 1],
    ];

    $chkM = $pdo->prepare('SELECT COUNT(*) FROM catalog_categories WHERE scope = "model" AND slug = :slug');
    $insM = $pdo->prepare(
        'INSERT INTO catalog_categories (id, slug, name, scope, sort_order, snap_to_wall)
         VALUES (:id, :slug, :name, "model", :ord, :snap)'
    );
    foreach ($modelDefaults as [$slug, $name, $ord, $snap]) {
        $chkM->execute([':slug' => $slug]);
        if ((int)$chkM->fetchColumn() === 0) {
            $insM->execute([
                ':id' => 'cat_mdl_' . $slug,
                ':slug' => $slug,
                ':name' => $name,
                ':ord' => $ord,
                ':snap' => $snap,
            ]);
        }
    }

    $textureDefaults = [
        ['wall', 'Стени / Тапети', 10, 0],
        ['floor', 'Подове / Паркет', 20, 0],
        ['tiles', 'Плочки / Гранитогрес', 30, 0],
        ['furniture', 'Мебели / Дамаски / Декори', 40, 0],
    ];

    $chkT = $pdo->prepare('SELECT COUNT(*) FROM catalog_categories WHERE scope = "texture" AND slug = :slug');
    $insT = $pdo->prepare(
        'INSERT INTO catalog_categories (id, slug, name, scope, sort_order, snap_to_wall)
         VALUES (:id, :slug, :name, "texture", :ord, :snap)'
    );
    foreach ($textureDefaults as [$slug, $name, $ord, $snap]) {
        $chkT->execute([':slug' => $slug]);
        if ((int)$chkT->fetchColumn() === 0) {
            $insT->execute([
                ':id' => 'cat_tex_' . $slug,
                ':slug' => $slug,
                ':name' => $name,
                ':ord' => $ord,
                ':snap' => $snap,
            ]);
        }
    }
}

function ensureSchema(PDO $pdo): void {
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS catalog_categories (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            slug VARCHAR(64) NOT NULL,
            name VARCHAR(120) NOT NULL,
            scope VARCHAR(16) NOT NULL DEFAULT 'model',
            sort_order INT NOT NULL DEFAULT 100,
            snap_to_wall TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_scope_slug (scope, slug),
            INDEX idx_cat_scope (scope, sort_order)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    seedDefaultCategories($pdo);

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS models (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            sku VARCHAR(64) NULL,
            brand VARCHAR(100) NULL,
            series VARCHAR(100) NULL,
            electrical_type VARCHAR(64) NULL,
            category VARCHAR(64) NOT NULL DEFAULT 'other',
            color VARCHAR(64) NULL,
            material VARCHAR(100) NULL,
            style VARCHAR(100) NULL,
            tags_json LONGTEXT NULL,
            changeable_material_slots JSON NULL,
            material_slot_labels JSON NULL,
            width_cm INT NOT NULL DEFAULT 100,
            height_cm INT NOT NULL DEFAULT 100,
            depth_cm INT NOT NULL DEFAULT 100,
            scale_mode VARCHAR(32) NOT NULL DEFAULT 'fixed',
            scale_constraints LONGTEXT NULL,
            glb_url TEXT NULL,
            preview_url TEXT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            is_premium TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_models_cat (category),
            INDEX idx_models_brand (brand),
            INDEX idx_models_series (series),
            INDEX idx_models_color (color),
            INDEX idx_models_material (material),
            INDEX idx_models_style (style),
            INDEX idx_models_sku (sku)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    if (!columnExists($pdo, 'models', 'is_premium')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN is_premium TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active");
    }
    if (!columnExists($pdo, 'models', 'sku')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN sku VARCHAR(64) NULL AFTER name");
    }
    if (!columnExists($pdo, 'models', 'brand')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN brand VARCHAR(100) NULL AFTER sku");
    }
    if (!columnExists($pdo, 'models', 'series')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN series VARCHAR(100) NULL AFTER brand");
    }
    if (!columnExists($pdo, 'models', 'electrical_type')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN electrical_type VARCHAR(64) NULL AFTER series");
    }
    if (!columnExists($pdo, 'models', 'color')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN color VARCHAR(64) NULL AFTER category");
    }
    if (!columnExists($pdo, 'models', 'material')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN material VARCHAR(100) NULL AFTER color");
    }
    if (!columnExists($pdo, 'models', 'style')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN style VARCHAR(100) NULL AFTER material");
    }
    if (!columnExists($pdo, 'models', 'tags_json')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN tags_json LONGTEXT NULL AFTER style");
    }
    if (!columnExists($pdo, 'models', 'changeable_material_slots')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN changeable_material_slots JSON NULL");
    }
    if (!columnExists($pdo, 'models', 'material_slot_labels')) {
        $pdo->exec("ALTER TABLE models ADD COLUMN material_slot_labels JSON NULL AFTER changeable_material_slots");
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS textures (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            sku VARCHAR(64) NULL,
            category VARCHAR(64) NOT NULL DEFAULT 'floor',
            color VARCHAR(64) NULL,
            finish VARCHAR(64) NULL,
            tags_json LONGTEXT NULL,
            map_url TEXT NOT NULL,
            tile_width_m DECIMAL(6,3) NOT NULL DEFAULT 0.600,
            tile_height_m DECIMAL(6,3) NOT NULL DEFAULT 0.600,
            roughness DECIMAL(4,2) NOT NULL DEFAULT 0.50,
            metalness DECIMAL(4,2) NOT NULL DEFAULT 0.05,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            is_premium TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_tex_cat (category),
            INDEX idx_tex_color (color),
            INDEX idx_tex_finish (finish)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    if (!columnExists($pdo, 'textures', 'is_premium')) {
        $pdo->exec("ALTER TABLE textures ADD COLUMN is_premium TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active");
    }
    if (!columnExists($pdo, 'textures', 'sku')) {
        $pdo->exec("ALTER TABLE textures ADD COLUMN sku VARCHAR(64) NULL AFTER name");
    }
    if (!columnExists($pdo, 'textures', 'color')) {
        $pdo->exec("ALTER TABLE textures ADD COLUMN color VARCHAR(64) NULL AFTER category");
    }
    if (!columnExists($pdo, 'textures', 'finish')) {
        $pdo->exec("ALTER TABLE textures ADD COLUMN finish VARCHAR(64) NULL AFTER color");
    }
    if (!columnExists($pdo, 'textures', 'tags_json')) {
        $pdo->exec("ALTER TABLE textures ADD COLUMN tags_json LONGTEXT NULL AFTER finish");
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS scenes (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            user_id VARCHAR(64) NULL,
            team_id VARCHAR(64) NULL,
            title VARCHAR(255) NOT NULL DEFAULT 'Интериорен проект',
            scene_data LONGTEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_scenes_user (user_id),
            INDEX idx_scenes_team (team_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    if (!columnExists($pdo, 'scenes', 'user_id')) {
        $pdo->exec("ALTER TABLE scenes ADD COLUMN user_id VARCHAR(64) NULL AFTER id");
    }
    if (!columnExists($pdo, 'scenes', 'team_id')) {
        $pdo->exec("ALTER TABLE scenes ADD COLUMN team_id VARCHAR(64) NULL AFTER user_id");
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS scene_shares (
            id INT AUTO_INCREMENT PRIMARY KEY,
            scene_id VARCHAR(64) NOT NULL,
            owner_user_id VARCHAR(64) NOT NULL,
            shared_with_user_id VARCHAR(64) NULL,
            shared_with_email VARCHAR(120) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_scene_email (scene_id, shared_with_email),
            INDEX idx_shared_user (shared_with_user_id),
            INDEX idx_shared_email (shared_with_email)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $colCheck = $pdo->prepare(
        "SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = :db AND TABLE_NAME = 'scene_shares' AND COLUMN_NAME = 'owner_user_id'"
    );
    $colCheck->execute([':db' => DB_NAME]);
    $ownerColType = strtolower((string)$colCheck->fetchColumn());
    if ($ownerColType !== '' && $ownerColType !== 'varchar') {
        $pdo->exec("
            ALTER TABLE scene_shares
            MODIFY COLUMN owner_user_id VARCHAR(64) NOT NULL,
            MODIFY COLUMN shared_with_user_id VARCHAR(64) NULL
        ");
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS apartment_templates (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description TEXT NULL,
            ceiling_height_m DECIMAL(5,2) NOT NULL DEFAULT 2.65,
            default_thickness_m DECIMAL(5,2) NOT NULL DEFAULT 0.15,
            walls_json LONGTEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS teams (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            owner_user_id VARCHAR(64) NOT NULL,
            shared_ai_credits INT NOT NULL DEFAULT 0,
            max_members INT NOT NULL DEFAULT 10,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS users (
            id VARCHAR(64) NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'pending_approval',
            role VARCHAR(32) NOT NULL DEFAULT 'user',
            plan_level VARCHAR(32) NOT NULL DEFAULT 'free',
            ai_credits_balance INT NOT NULL DEFAULT 0,
            team_id VARCHAR(64) NULL,
            team_role VARCHAR(32) NULL,
            team_credit_limit INT NOT NULL DEFAULT 0,
            team_credits_used INT NOT NULL DEFAULT 0,
            last_login_at TIMESTAMP NULL DEFAULT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_users_status (status),
            INDEX idx_users_team (team_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS user_sessions (
            token VARCHAR(128) NOT NULL PRIMARY KEY,
            user_id VARCHAR(64) NOT NULL,
            expires_at DATETIME NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_sessions_user (user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS system_settings (
            setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
            setting_value LONGTEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS credit_ledger (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            user_id VARCHAR(64) NULL,
            team_id VARCHAR(64) NULL,
            actor_user_id VARCHAR(64) NULL,
            delta INT NOT NULL,
            source_type VARCHAR(32) NOT NULL DEFAULT 'manual_admin',
            reason VARCHAR(255) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_ledger_user (user_id),
            INDEX idx_ledger_team (team_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS audit_logs (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            actor_user_id VARCHAR(64) NULL,
            actor_name VARCHAR(255) NULL,
            event_type VARCHAR(64) NOT NULL,
            target_id VARCHAR(64) NULL,
            details TEXT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $stmtCheck = $pdo->prepare('SELECT COUNT(*) FROM system_settings WHERE setting_key = :k');
    $stmtCheck->execute([':k' => 'require_admin_approval']);
    if ((int)$stmtCheck->fetchColumn() === 0) {
        $ins = $pdo->prepare('INSERT INTO system_settings (setting_key, setting_value) VALUES (:k, :v)');
        $ins->execute([':k' => 'require_admin_approval', ':v' => '1']);
    }

    $stmtCheck->execute([':k' => 'plan_configs']);
    if ((int)$stmtCheck->fetchColumn() === 0) {
        $ins = $pdo->prepare('INSERT INTO system_settings (setting_key, setting_value) VALUES (:k, :v)');
        $ins->execute([
            ':k' => 'plan_configs',
            ':v' => json_encode(getDefaultPlanConfig(), JSON_UNESCAPED_UNICODE),
        ]);
    }
}

function logAudit(PDO $pdo, ?array $actor, string $eventType, ?string $targetId = null, ?string $details = null): void {
    try {
        $stmt = $pdo->prepare(
            'INSERT INTO audit_logs (actor_user_id, actor_name, event_type, target_id, details) VALUES (:uid, :uname, :evt, :tid, :det)'
        );
        $stmt->execute([
            ':uid' => $actor['id'] ?? null,
            ':uname' => $actor['name'] ?? 'System / Legacy Admin',
            ':evt' => $eventType,
            ':tid' => $targetId,
            ':det' => $details,
        ]);
    } catch (Throwable) {
        // Не прекъсваме основната операция при грешка в лога
    }
}

function getSystemSettingsMap(PDO $pdo): array {
    $stmt = $pdo->query('SELECT setting_key, setting_value FROM system_settings');
    $map = [];
    foreach ($stmt->fetchAll() as $row) {
        $map[(string)$row['setting_key']] = (string)$row['setting_value'];
    }
    $requireApproval = ($map['require_admin_approval'] ?? '1') === '1';
    $planConfigs = getDefaultPlanConfig();
    if (!empty($map['plan_configs'])) {
        $decoded = json_decode($map['plan_configs'], true);
        if (is_array($decoded)) {
            $planConfigs = array_replace_recursive($planConfigs, $decoded);
        }
    }
    return [
        'requireAdminApproval' => $requireApproval,
        'planConfigs' => $planConfigs,
    ];
}

function getBearerToken(): string {
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (preg_match('/Bearer\s+([a-zA-Z0-9._-]+)/i', (string)$auth, $m)) {
        return $m[1];
    }
    return '';
}

function getProvidedAdminPassword(): string {
    $headerPass = $_SERVER['HTTP_X_ADMIN_PASSWORD'] ?? '';
    if ($headerPass !== '') {
        return trim((string)$headerPass);
    }
    if (isset($_POST['adminPassword']) && is_string($_POST['adminPassword'])) {
        return trim($_POST['adminPassword']);
    }
    return '';
}

function mapUserPublic(PDO $pdo, array $u): array {
    $teamInfo = null;
    if (!empty($u['team_id'])) {
        $tStmt = $pdo->prepare('SELECT id, name, owner_user_id, shared_ai_credits, max_members FROM teams WHERE id = :tid');
        $tStmt->execute([':tid' => $u['team_id']]);
        $tRow = $tStmt->fetch();
        if ($tRow) {
            $teamInfo = [
                'id' => (string)$tRow['id'],
                'name' => (string)$tRow['name'],
                'ownerUserId' => (string)$tRow['owner_user_id'],
                'sharedAiCredits' => (int)$tRow['shared_ai_credits'],
                'maxMembers' => (int)$tRow['max_members'],
            ];
        }
    }

    $personalCredits = (int)$u['ai_credits_balance'];
    $availableTeamCredits = 0;
    if ($teamInfo) {
        if (($u['team_role'] ?? '') === 'owner') {
            $availableTeamCredits = $teamInfo['sharedAiCredits'];
        } else {
            $quotaRemaining = max(0, (int)$u['team_credit_limit'] - (int)$u['team_credits_used']);
            $availableTeamCredits = min($teamInfo['sharedAiCredits'], $quotaRemaining);
        }
    }

    return [
        'id' => (string)$u['id'],
        'name' => (string)$u['name'],
        'email' => (string)$u['email'],
        'status' => (string)$u['status'],
        'role' => (string)$u['role'],
        'planLevel' => (string)$u['plan_level'],
        'aiCreditsBalance' => $personalCredits,
        'teamAvailableCredits' => $availableTeamCredits,
        'totalAvailableCredits' => $personalCredits + $availableTeamCredits,
        'teamId' => $u['team_id'] ? (string)$u['team_id'] : null,
        'teamRole' => $u['team_role'] ? (string)$u['team_role'] : null,
        'teamCreditLimit' => (int)$u['team_credit_limit'],
        'teamCreditsUsed' => (int)$u['team_credits_used'],
        'team' => $teamInfo,
        'lastLoginAt' => $u['last_login_at'] ? (string)$u['last_login_at'] : null,
        'createdAt' => (string)$u['created_at'],
    ];
}

function getCurrentAuthUser(PDO $pdo): ?array {
    $token = getBearerToken();
    if ($token !== '') {
        $stmt = $pdo->prepare(
            'SELECT u.* FROM user_sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token = :tok AND s.expires_at > NOW()
             LIMIT 1'
        );
        $stmt->execute([':tok' => $token]);
        $user = $stmt->fetch();
        if ($user) {
            return $user;
        }
    }

    $legacyPass = getProvidedAdminPassword();
    if ($legacyPass !== '' && hash_equals(ADMIN_PASSWORD, $legacyPass)) {
        $stmt = $pdo->query("SELECT * FROM users WHERE role = 'super_admin' ORDER BY created_at ASC LIMIT 1");
        $sa = $stmt->fetch();
        if ($sa) {
            return $sa;
        }
        return [
            'id' => 'legacy_super_admin',
            'name' => 'Super Admin',
            'email' => 'admin@glb3d.com',
            'status' => 'active',
            'role' => 'super_admin',
            'plan_level' => 'plan_4',
            'ai_credits_balance' => 999999,
            'team_id' => null,
            'team_role' => null,
            'team_credit_limit' => 0,
            'team_credits_used' => 0,
            'last_login_at' => null,
            'created_at' => date('Y-m-d H:i:s'),
        ];
    }

    return null;
}

function requireActiveUser(PDO $pdo): array {
    $user = getCurrentAuthUser($pdo);
    if (!$user) {
        sendJson(['ok' => false, 'error' => 'Необходим е вход в системата.'], 401);
    }
    if (($user['status'] ?? '') === 'pending_approval') {
        sendJson(['ok' => false, 'error' => 'Профилът Ви очаква одобрение от администратор.'], 403);
    }
    if (($user['status'] ?? '') !== 'active') {
        sendJson(['ok' => false, 'error' => 'Профилът Ви е временно спрян.'], 403);
    }
    return $user;
}

function requireRoles(PDO $pdo, array $allowedRoles): array {
    $user = requireActiveUser($pdo);
    if (!in_array((string)$user['role'], $allowedRoles, true)) {
        sendJson(['ok' => false, 'error' => 'Нямате права за тази операция.'], 403);
    }
    return $user;
}

function sanitizeSlug(string $value): string {
    $slug = preg_replace('/[^a-zA-Z0-9_-]+/', '-', $value) ?? 'file';
    $slug = trim($slug, '-_');
    return $slug !== '' ? substr($slug, 0, 50) : 'file';
}

function saveUploadedFile(array $fileInfo, string $subDir, array $allowedExtensions): string {
    if (!isset($fileInfo['error']) || is_array($fileInfo['error'])) {
        throw new RuntimeException('Невалидни данни за качен файл.');
    }

    if ((int)$fileInfo['error'] !== UPLOAD_ERR_OK) {
        throw new RuntimeException('Грешка при качване на файл (код ' . (int)$fileInfo['error'] . ').');
    }

    $tmpName = (string)($fileInfo['tmp_name'] ?? '');
    $origName = (string)($fileInfo['name'] ?? 'file');
    $ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));

    if (!in_array($ext, $allowedExtensions, true)) {
        throw new RuntimeException('Непозволен файлов формат: .' . $ext);
    }

    $uploadRoot = __DIR__ . '/uploads/' . trim($subDir, '/');
    if (!is_dir($uploadRoot) && !mkdir($uploadRoot, 0755, true) && !is_dir($uploadRoot)) {
        throw new RuntimeException('Неуспешно създаване на директория за качване.');
    }

    $basePart = sanitizeSlug(pathinfo($origName, PATHINFO_FILENAME));
    $fileName = $basePart . '-' . date('YmdHis') . '-' . bin2hex(random_bytes(4)) . '.' . $ext;
    $targetPath = $uploadRoot . '/' . $fileName;

    if (!move_uploaded_file($tmpName, $targetPath)) {
        throw new RuntimeException('Неуспешно преместване на качения файл на сървъра.');
    }

    return getBaseUrl() . '/uploads/' . trim($subDir, '/') . '/' . $fileName;
}

function deleteFileByUrlIfLocal(?string $url): void {
    if (!$url) return;
    $baseUrl = getBaseUrl();
    $prefix = $baseUrl . '/uploads/';
    if (strpos($url, $prefix) !== 0) return;

    $relative = substr($url, strlen($baseUrl) + 1);
    $relative = str_replace(['..', '\\'], ['', '/'], $relative);
    $fullPath = __DIR__ . '/' . $relative;

    if (is_file($fullPath)) {
        @unlink($fullPath);
    }
}

function getFolderSizeBytes(string $dir): int {
    if (!is_dir($dir)) return 0;
    $size = 0;
    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS)
    );
    foreach ($iterator as $file) {
        if ($file->isFile()) {
            $size += $file->getSize();
        }
    }
    return $size;
}

function mapCategoryRow(array $row): array {
    return [
        'id' => (string)$row['id'],
        'slug' => (string)$row['slug'],
        'name' => (string)$row['name'],
        'scope' => (string)$row['scope'],
        'sortOrder' => (int)$row['sort_order'],
        'snapToWall' => (int)($row['snap_to_wall'] ?? 0) === 1,
    ];
}

function mapModelRow(array $row): array {
    $constraintsRaw = $row['scale_constraints'] ?? ($row['scale_constraints_json'] ?? null);
    $constraints = null;
    if (is_string($constraintsRaw) && $constraintsRaw !== '') {
        $decoded = json_decode($constraintsRaw, true);
        if (is_array($decoded)) {
            $constraints = $decoded;
        }
    }

    $slotLabels = decodeMaterialSlotLabels($row['material_slot_labels'] ?? null);

    return [
        'id' => (string)$row['id'],
        'name' => (string)$row['name'],
        'sku' => $row['sku'] !== null && $row['sku'] !== '' ? (string)$row['sku'] : undefined_or_null(),
        'brand' => isset($row['brand']) && $row['brand'] !== null && $row['brand'] !== '' ? (string)$row['brand'] : null,
        'series' => isset($row['series']) && $row['series'] !== null && $row['series'] !== '' ? (string)$row['series'] : null,
        'electricalType' => isset($row['electrical_type']) && $row['electrical_type'] !== null && $row['electrical_type'] !== '' ? (string)$row['electrical_type'] : null,
        'category' => (string)$row['category'],
        'color' => $row['color'] !== null && $row['color'] !== '' ? (string)$row['color'] : null,
        'material' => $row['material'] !== null && $row['material'] !== '' ? (string)$row['material'] : null,
        'style' => $row['style'] !== null && $row['style'] !== '' ? (string)$row['style'] : null,
        'tags' => decodeTags($row['tags_json'] ?? null),
        'changeableMaterialSlots' => decodeMaterialSlots($row['changeable_material_slots'] ?? null),
        'materialSlotLabels' => count($slotLabels) > 0 ? $slotLabels : new stdClass(),
        'dimensionsCm' => [
            'width' => (int)$row['width_cm'],
            'height' => (int)$row['height_cm'],
            'depth' => (int)$row['depth_cm'],
        ],
        'scaleMode' => (string)$row['scale_mode'],
        'scaleConstraints' => $constraints,
        'glbUrl' => $row['glb_url'] !== null && $row['glb_url'] !== '' ? (string)$row['glb_url'] : null,
        'previewUrl' => $row['preview_url'] !== null && $row['preview_url'] !== '' ? (string)$row['preview_url'] : null,
        'isActive' => (int)$row['is_active'] === 1,
        'isPremium' => (int)($row['is_premium'] ?? 0) === 1,
    ];
}

function undefined_or_null(): ?string {
    return null;
}

function mapTextureRow(array $row): array {
    return [
        'id' => (string)$row['id'],
        'name' => (string)$row['name'],
        'sku' => $row['sku'] !== null && $row['sku'] !== '' ? (string)$row['sku'] : null,
        'category' => (string)$row['category'],
        'color' => $row['color'] !== null && $row['color'] !== '' ? (string)$row['color'] : null,
        'finish' => $row['finish'] !== null && $row['finish'] !== '' ? (string)$row['finish'] : null,
        'tags' => decodeTags($row['tags_json'] ?? null),
        'mapUrl' => (string)$row['map_url'],
        'tileWidthM' => (float)$row['tile_width_m'],
        'tileHeightM' => (float)$row['tile_height_m'],
        'roughness' => (float)$row['roughness'],
        'metalness' => (float)$row['metalness'],
        'isActive' => (int)$row['is_active'] === 1,
        'isPremium' => (int)($row['is_premium'] ?? 0) === 1,
    ];
}

function mapTemplateRow(array $row): array {
    $walls = [];
    $openings = [];
    $floorZones = [];

    if (!empty($row['walls_json'])) {
        $decoded = json_decode((string)$row['walls_json'], true);
        if (is_array($decoded)) {
            if (array_key_exists('walls', $decoded) && is_array($decoded['walls'])) {
                $walls = $decoded['walls'];
                $openings = is_array($decoded['openings'] ?? null) ? $decoded['openings'] : [];
                $floorZones = is_array($decoded['floorZones'] ?? null) ? $decoded['floorZones'] : [];
            } else {
                $walls = $decoded;
            }
        }
    }

    return [
        'id' => (string)$row['id'],
        'name' => (string)$row['name'],
        'description' => $row['description'] !== null && $row['description'] !== ''
            ? (string)$row['description']
            : null,
        'ceilingHeightM' => (float)$row['ceiling_height_m'],
        'defaultThicknessM' => (float)$row['default_thickness_m'],
        'walls' => $walls,
        'openings' => $openings,
        'floorZones' => $floorZones,
        'updatedAt' => (string)$row['updated_at'],
    ];
}

function createSessionForUser(PDO $pdo, string $userId): string {
    $token = bin2hex(random_bytes(32));
    $expiresAt = date('Y-m-d H:i:s', time() + 60 * 60 * 24 * 30);
    $stmt = $pdo->prepare('INSERT INTO user_sessions (token, user_id, expires_at) VALUES (:tok, :uid, :exp)');
    $stmt->execute([
        ':tok' => $token,
        ':uid' => $userId,
        ':exp' => $expiresAt,
    ]);
    return $token;
}

try {
    $pdo = getDbConnection();
    ensureSchema($pdo);

    $action = (string)($_GET['action'] ?? $_POST['action'] ?? '');

    switch ($action) {
        case 'ping': {
            sendJson([
                'ok' => true,
                'service' => 'Interior Studio 3D API v2.4',
                'timestamp' => date('c'),
            ]);
            break;
        }

        // =========================================================================
        // ДИНАМИЧНИ КАТЕГОРИИ (3D МОДЕЛИ И ТЕКСТУРИ)
        // =========================================================================

        case 'list_categories': {
            $scope = trim((string)($_GET['scope'] ?? ''));
            if (in_array($scope, ['model', 'texture'], true)) {
                $stmt = $pdo->prepare('SELECT * FROM catalog_categories WHERE scope = :sc ORDER BY sort_order ASC, name ASC');
                $stmt->execute([':sc' => $scope]);
            } else {
                $stmt = $pdo->query('SELECT * FROM catalog_categories ORDER BY scope ASC, sort_order ASC, name ASC');
            }
            $rows = $stmt->fetchAll();
            sendJson(['ok' => true, 'categories' => array_map('mapCategoryRow', $rows)]);
            break;
        }

        case 'save_category': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($input)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни за категорията.'], 400);
            }

            $scope = trim((string)($input['scope'] ?? 'model'));
            if (!in_array($scope, ['model', 'texture'], true)) {
                $scope = 'model';
            }

            $name = trim((string)($input['name'] ?? ''));
            if ($name === '') {
                sendJson(['ok' => false, 'error' => 'Името на категорията е задължително.'], 400);
            }

            $existingId = trim((string)($input['id'] ?? ''));
            $existingRow = null;
            if ($existingId !== '') {
                $st = $pdo->prepare('SELECT * FROM catalog_categories WHERE id = :id');
                $st->execute([':id' => $existingId]);
                $existingRow = $st->fetch() ?: null;
            }

            $id = $existingRow ? (string)$existingRow['id'] : ('cat_' . $scope . '_' . time() . '_' . bin2hex(random_bytes(2)));
            $slug = $existingRow
                ? (string)$existingRow['slug']
                : slugifyCategory((string)($input['slug'] ?? $name));

            if (!$existingRow) {
                $chkSlug = $pdo->prepare('SELECT COUNT(*) FROM catalog_categories WHERE scope = :sc AND slug = :sl');
                $chkSlug->execute([':sc' => $scope, ':sl' => $slug]);
                if ((int)$chkSlug->fetchColumn() > 0) {
                    $slug = substr($slug, 0, 50) . '_' . substr(bin2hex(random_bytes(2)), 0, 4);
                }
            }

            $sortOrder = isset($input['sortOrder']) ? (int)$input['sortOrder'] : ($existingRow ? (int)$existingRow['sort_order'] : 100);
            $snapToWall = array_key_exists('snapToWall', $input)
                ? (!empty($input['snapToWall']) ? 1 : 0)
                : ($existingRow ? (int)$existingRow['snap_to_wall'] : 0);

            if ($existingRow) {
                $pdo->prepare(
                    'UPDATE catalog_categories SET name = :name, sort_order = :ord, snap_to_wall = :snap WHERE id = :id'
                )->execute([
                    ':name' => $name,
                    ':ord' => $sortOrder,
                    ':snap' => $snapToWall,
                    ':id' => $id,
                ]);
            } else {
                $pdo->prepare(
                    'INSERT INTO catalog_categories (id, slug, name, scope, sort_order, snap_to_wall)
                     VALUES (:id, :slug, :name, :scope, :ord, :snap)'
                )->execute([
                    ':id' => $id,
                    ':slug' => $slug,
                    ':name' => $name,
                    ':scope' => $scope,
                    ':ord' => $sortOrder,
                    ':snap' => $snapToWall,
                ]);
            }

            $stAfter = $pdo->prepare('SELECT * FROM catalog_categories WHERE id = :id');
            $stAfter->execute([':id' => $id]);
            logAudit($pdo, $actor, $existingRow ? 'category_updated' : 'category_created', $id, "{$scope}: {$name} ({$slug})");
            sendJson(['ok' => true, 'category' => mapCategoryRow($stAfter->fetch())]);
            break;
        }

        case 'delete_category': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $id = trim((string)($input['id'] ?? ''));
            if ($id === '') {
                sendJson(['ok' => false, 'error' => 'Липсва ID на категорията.'], 400);
            }

            $st = $pdo->prepare('SELECT * FROM catalog_categories WHERE id = :id');
            $st->execute([':id' => $id]);
            $row = $st->fetch();
            if (!$row) {
                sendJson(['ok' => false, 'error' => 'Категорията не е намерена.'], 404);
            }

            $pdo->prepare('DELETE FROM catalog_categories WHERE id = :id')->execute([':id' => $id]);
            logAudit($pdo, $actor, 'category_deleted', $id, "{$row['scope']}: {$row['name']}");
            sendJson(['ok' => true, 'deletedId' => $id]);
            break;
        }

        // =========================================================================
        // АВТЕНТИКАЦИЯ И ПРОФИЛ (AUTH)
        // =========================================================================

        case 'register': {
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($input)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни.'], 400);
            }

            $name = trim((string)($input['name'] ?? ''));
            $email = mb_strtolower(trim((string)($input['email'] ?? '')));
            $password = (string)($input['password'] ?? '');

            if ($name === '' || mb_strlen($name) < 2) {
                sendJson(['ok' => false, 'error' => 'Въведете име (поне 2 символа).'], 400);
            }
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                sendJson(['ok' => false, 'error' => 'Невалиден имейл адрес.'], 400);
            }
            if (mb_strlen($password) < 6) {
                sendJson(['ok' => false, 'error' => 'Паролата трябва да е поне 6 символа.'], 400);
            }

            $check = $pdo->prepare('SELECT id FROM users WHERE email = :email LIMIT 1');
            $check->execute([':email' => $email]);
            if ($check->fetch()) {
                sendJson(['ok' => false, 'error' => 'Вече съществува регистрация с този имейл.'], 409);
            }

            $saCount = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'super_admin'")->fetchColumn();
            $settings = getSystemSettingsMap($pdo);

            $isFirstSuperAdmin = $saCount === 0;
            $role = $isFirstSuperAdmin ? 'super_admin' : 'user';
            $planLevel = $isFirstSuperAdmin ? 'plan_4' : 'free';
            $status = $isFirstSuperAdmin
                ? 'active'
                : ($settings['requireAdminApproval'] ? 'pending_approval' : 'active');
            $initialCredits = $isFirstSuperAdmin
                ? 10000
                : (int)($settings['planConfigs']['free']['monthlyAiCredits'] ?? 0);

            $userId = 'usr_' . time() . '_' . bin2hex(random_bytes(3));
            $hash = password_hash($password, PASSWORD_DEFAULT);

            $ins = $pdo->prepare(
                'INSERT INTO users (id, name, email, password_hash, status, role, plan_level, ai_credits_balance)
                 VALUES (:id, :name, :email, :hash, :status, :role, :plan, :credits)'
            );
            $ins->execute([
                ':id' => $userId,
                ':name' => $name,
                ':email' => $email,
                ':hash' => $hash,
                ':status' => $status,
                ':role' => $role,
                ':plan' => $planLevel,
                ':credits' => $initialCredits,
            ]);

            if ($isFirstSuperAdmin) {
                $updScenes = $pdo->prepare('UPDATE scenes SET user_id = :uid WHERE user_id IS NULL');
                $updScenes->execute([':uid' => $userId]);
            }

            $pdo->prepare('UPDATE scene_shares SET shared_with_user_id = :uid WHERE LOWER(shared_with_email) = :email')
                ->execute([':uid' => $userId, ':email' => $email]);

            $stmtUser = $pdo->prepare('SELECT * FROM users WHERE id = :id');
            $stmtUser->execute([':id' => $userId]);
            $newUser = $stmtUser->fetch();

            logAudit($pdo, $newUser, 'user_registered', $userId, "Статус: {$status}, Роля: {$role}");

            $token = $status === 'active' ? createSessionForUser($pdo, $userId) : null;

            sendJson([
                'ok' => true,
                'token' => $token,
                'requiresApproval' => $status === 'pending_approval',
                'user' => mapUserPublic($pdo, $newUser),
                'settings' => $settings,
            ]);
            break;
        }

        case 'login': {
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($input)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни.'], 400);
            }

            $email = mb_strtolower(trim((string)($input['email'] ?? '')));
            $password = (string)($input['password'] ?? '');

            $stmt = $pdo->prepare('SELECT * FROM users WHERE email = :email LIMIT 1');
            $stmt->execute([':email' => $email]);
            $user = $stmt->fetch();

            if (!$user || !password_verify($password, (string)$user['password_hash'])) {
                sendJson(['ok' => false, 'error' => 'Грешен имейл или парола.'], 401);
            }

            $settings = getSystemSettingsMap($pdo);

            if ((string)$user['status'] === 'pending_approval') {
                sendJson([
                    'ok' => true,
                    'token' => null,
                    'requiresApproval' => true,
                    'user' => mapUserPublic($pdo, $user),
                    'settings' => $settings,
                ]);
            }

            if ((string)$user['status'] !== 'active') {
                sendJson(['ok' => false, 'error' => 'Акаунтът Ви е деактивиран от администратор.'], 403);
            }

            $upd = $pdo->prepare('UPDATE users SET last_login_at = NOW() WHERE id = :id');
            $upd->execute([':id' => $user['id']]);

            $token = createSessionForUser($pdo, (string)$user['id']);
            logAudit($pdo, $user, 'user_login', (string)$user['id']);

            sendJson([
                'ok' => true,
                'token' => $token,
                'requiresApproval' => false,
                'user' => mapUserPublic($pdo, $user),
                'settings' => $settings,
            ]);
            break;
        }

        case 'me': {
            $settings = getSystemSettingsMap($pdo);
            $user = getCurrentAuthUser($pdo);
            if (!$user) {
                sendJson([
                    'ok' => true,
                    'authenticated' => false,
                    'user' => null,
                    'settings' => $settings,
                ]);
            }
            sendJson([
                'ok' => true,
                'authenticated' => ($user['status'] ?? '') === 'active',
                'requiresApproval' => ($user['status'] ?? '') === 'pending_approval',
                'user' => mapUserPublic($pdo, $user),
                'settings' => $settings,
            ]);
            break;
        }

        case 'logout': {
            $token = getBearerToken();
            if ($token !== '') {
                $del = $pdo->prepare('DELETE FROM user_sessions WHERE token = :tok');
                $del->execute([':tok' => $token]);
            }
            sendJson(['ok' => true]);
            break;
        }

        case 'verify_admin': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            sendJson([
                'ok' => true,
                'authenticated' => true,
                'role' => $actor['role'],
            ]);
            break;
        }

        // =========================================================================
        // АДМИНИСТРАЦИЯ НА ПОТРЕБИТЕЛИ, РОЛИ И AI КРЕДИТИ
        // =========================================================================

        case 'admin_dashboard_stats': {
            requireRoles($pdo, ['super_admin', 'admin']);

            $totalUsers = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
            $pendingUsers = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE status = 'pending_approval'")->fetchColumn();
            $activeUsers = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE status = 'active'")->fetchColumn();
            $totalScenes = (int)$pdo->query('SELECT COUNT(*) FROM scenes')->fetchColumn();
            $totalModels = (int)$pdo->query('SELECT COUNT(*) FROM models')->fetchColumn();
            $totalTextures = (int)$pdo->query('SELECT COUNT(*) FROM textures')->fetchColumn();
            $totalTeams = (int)$pdo->query('SELECT COUNT(*) FROM teams')->fetchColumn();
            $totalUserCredits = (int)$pdo->query('SELECT COALESCE(SUM(ai_credits_balance), 0) FROM users')->fetchColumn();
            $totalTeamCredits = (int)$pdo->query('SELECT COALESCE(SUM(shared_ai_credits), 0) FROM teams')->fetchColumn();
            $uploadsBytes = getFolderSizeBytes(__DIR__ . '/uploads');

            $logsStmt = $pdo->query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 30');
            $recentLogs = $logsStmt->fetchAll();

            sendJson([
                'ok' => true,
                'stats' => [
                    'totalUsers' => $totalUsers,
                    'pendingUsers' => $pendingUsers,
                    'activeUsers' => $activeUsers,
                    'totalScenes' => $totalScenes,
                    'totalModels' => $totalModels,
                    'totalTextures' => $totalTextures,
                    'totalTeams' => $totalTeams,
                    'totalAiCreditsInCirculation' => $totalUserCredits + $totalTeamCredits,
                    'storageUsedMb' => round($uploadsBytes / (1024 * 1024), 2),
                ],
                'recentLogs' => $recentLogs,
            ]);
            break;
        }

        case 'admin_list_users': {
            requireRoles($pdo, ['super_admin', 'admin']);
            $stmt = $pdo->query('SELECT * FROM users ORDER BY FIELD(status, "pending_approval", "active", "suspended"), created_at DESC');
            $rows = $stmt->fetchAll();
            $users = array_map(static fn(array $r) => mapUserPublic($pdo, $r), $rows);
            sendJson(['ok' => true, 'users' => $users]);
            break;
        }

        case 'admin_create_user': {
            $actor = requireRoles($pdo, ['super_admin', 'admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($input)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни.'], 400);
            }

            $name = trim((string)($input['name'] ?? ''));
            $email = mb_strtolower(trim((string)($input['email'] ?? '')));
            $password = (string)($input['password'] ?? '');
            $role = trim((string)($input['role'] ?? 'user'));
            $planLevel = trim((string)($input['planLevel'] ?? 'free'));
            $credits = max(0, (int)($input['aiCreditsBalance'] ?? 0));

            if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || mb_strlen($password) < 6) {
                sendJson(['ok' => false, 'error' => 'Попълнете валидно име, имейл и парола (мин. 6 символа).'], 400);
            }

            $allowedRoles = ($actor['role'] === 'super_admin')
                ? ['super_admin', 'admin', 'editor', 'user']
                : ['editor', 'user'];
            if (!in_array($role, $allowedRoles, true)) {
                $role = 'user';
            }

            if (!in_array($planLevel, ['free', 'plan_1', 'plan_2', 'plan_3', 'plan_4'], true)) {
                $planLevel = 'free';
            }

            $check = $pdo->prepare('SELECT id FROM users WHERE email = :email LIMIT 1');
            $check->execute([':email' => $email]);
            if ($check->fetch()) {
                sendJson(['ok' => false, 'error' => 'Този имейл вече е зает.'], 409);
            }

            $userId = 'usr_' . time() . '_' . bin2hex(random_bytes(3));
            $ins = $pdo->prepare(
                'INSERT INTO users (id, name, email, password_hash, status, role, plan_level, ai_credits_balance)
                 VALUES (:id, :name, :email, :hash, "active", :role, :plan, :credits)'
            );
            $ins->execute([
                ':id' => $userId,
                ':name' => $name,
                ':email' => $email,
                ':hash' => password_hash($password, PASSWORD_DEFAULT),
                ':role' => $role,
                ':plan' => $planLevel,
                ':credits' => $credits,
            ]);

            if ($credits > 0) {
                $led = $pdo->prepare(
                    'INSERT INTO credit_ledger (user_id, actor_user_id, delta, source_type, reason)
                     VALUES (:uid, :aid, :delta, "manual_admin", "Начален баланс при създаване на профил")'
                );
                $led->execute([':uid' => $userId, ':aid' => $actor['id'], ':delta' => $credits]);
            }

            $stmtAfter = $pdo->prepare('SELECT * FROM users WHERE id = :id');
            $stmtAfter->execute([':id' => $userId]);
            $created = $stmtAfter->fetch();

            logAudit($pdo, $actor, 'admin_created_user', $userId, "{$email} ({$role} / {$planLevel})");
            sendJson(['ok' => true, 'user' => mapUserPublic($pdo, $created)]);
            break;
        }

        case 'admin_update_user': {
            $actor = requireRoles($pdo, ['super_admin', 'admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $targetId = trim((string)($input['id'] ?? ''));

            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = :id');
            $stmt->execute([':id' => $targetId]);
            $target = $stmt->fetch();
            if (!$target) {
                sendJson(['ok' => false, 'error' => 'Потребителят не е намерен.'], 404);
            }

            if ((string)$target['role'] === 'super_admin' && (string)$actor['role'] !== 'super_admin') {
                sendJson(['ok' => false, 'error' => 'Само Super Admin може да променя друг Super Admin.'], 403);
            }

            $status = array_key_exists('status', $input) ? (string)$input['status'] : (string)$target['status'];
            if (!in_array($status, ['pending_approval', 'active', 'suspended'], true)) {
                $status = (string)$target['status'];
            }

            $role = array_key_exists('role', $input) ? (string)$input['role'] : (string)$target['role'];
            $allowedRoles = ($actor['role'] === 'super_admin')
                ? ['super_admin', 'admin', 'editor', 'user']
                : ['editor', 'user'];
            if (!in_array($role, $allowedRoles, true)) {
                $role = (string)$target['role'];
            }

            $planLevel = array_key_exists('planLevel', $input) ? (string)$input['planLevel'] : (string)$target['plan_level'];
            if (!in_array($planLevel, ['free', 'plan_1', 'plan_2', 'plan_3', 'plan_4'], true)) {
                $planLevel = (string)$target['plan_level'];
            }

            $name = array_key_exists('name', $input) && trim((string)$input['name']) !== ''
                ? trim((string)$input['name'])
                : (string)$target['name'];

            $upd = $pdo->prepare(
                'UPDATE users SET name = :name, status = :status, role = :role, plan_level = :plan WHERE id = :id'
            );
            $upd->execute([
                ':name' => $name,
                ':status' => $status,
                ':role' => $role,
                ':plan' => $planLevel,
                ':id' => $targetId,
            ]);

            if (!empty($input['newPassword']) && mb_strlen((string)$input['newPassword']) >= 6) {
                $pUpd = $pdo->prepare('UPDATE users SET password_hash = :h WHERE id = :id');
                $pUpd->execute([
                    ':h' => password_hash((string)$input['newPassword'], PASSWORD_DEFAULT),
                    ':id' => $targetId,
                ]);
            }

            $stmtAfter = $pdo->prepare('SELECT * FROM users WHERE id = :id');
            $stmtAfter->execute([':id' => $targetId]);
            $updated = $stmtAfter->fetch();

            logAudit($pdo, $actor, 'admin_updated_user', $targetId, "Статус: {$status}, Роля: {$role}, План: {$planLevel}");
            sendJson(['ok' => true, 'user' => mapUserPublic($pdo, $updated)]);
            break;
        }

        case 'admin_add_credits': {
            $actor = requireRoles($pdo, ['super_admin', 'admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $targetId = trim((string)($input['userId'] ?? ''));
            $delta = (int)($input['delta'] ?? 0);
            $reason = trim((string)($input['reason'] ?? 'Ръчно зареждане от администратор'));

            if ($targetId === '' || $delta === 0) {
                sendJson(['ok' => false, 'error' => 'Посочете потребител и брой кредити (различен от 0).'], 400);
            }

            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = :id');
            $stmt->execute([':id' => $targetId]);
            $target = $stmt->fetch();
            if (!$target) {
                sendJson(['ok' => false, 'error' => 'Потребителят не е намерен.'], 404);
            }

            $nextBalance = max(0, (int)$target['ai_credits_balance'] + $delta);
            $upd = $pdo->prepare('UPDATE users SET ai_credits_balance = :bal WHERE id = :id');
            $upd->execute([':bal' => $nextBalance, ':id' => $targetId]);

            $led = $pdo->prepare(
                'INSERT INTO credit_ledger (user_id, actor_user_id, delta, source_type, reason)
                 VALUES (:uid, :aid, :delta, "manual_admin", :reason)'
            );
            $led->execute([
                ':uid' => $targetId,
                ':aid' => $actor['id'],
                ':delta' => $delta,
                ':reason' => $reason,
            ]);

            $stmtAfter = $pdo->prepare('SELECT * FROM users WHERE id = :id');
            $stmtAfter->execute([':id' => $targetId]);
            $updated = $stmtAfter->fetch();

            logAudit($pdo, $actor, 'admin_added_credits', $targetId, "Кредити: {$delta} ({$reason})");
            sendJson(['ok' => true, 'user' => mapUserPublic($pdo, $updated)]);
            break;
        }

        case 'admin_delete_user': {
            $actor = requireRoles($pdo, ['super_admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $targetId = trim((string)($input['id'] ?? ''));

            if ($targetId === '' || $targetId === (string)$actor['id']) {
                sendJson(['ok' => false, 'error' => 'Не можете да изтриете собствения си Super Admin профил.'], 400);
            }

            $pdo->prepare('DELETE FROM user_sessions WHERE user_id = :id')->execute([':id' => $targetId]);
            $pdo->prepare('DELETE FROM users WHERE id = :id')->execute([':id' => $targetId]);
            logAudit($pdo, $actor, 'admin_deleted_user', $targetId);
            sendJson(['ok' => true, 'deletedId' => $targetId]);
            break;
        }

        // =========================================================================
        // ЕКИПИ И АГЕНЦИИ (TEAMS & SHARED AI CREDITS)
        // =========================================================================

        case 'admin_list_teams': {
            $actor = requireActiveUser($pdo);
            $isGlobalAdmin = in_array((string)$actor['role'], ['super_admin', 'admin'], true);

            if ($isGlobalAdmin) {
                $stmt = $pdo->query('SELECT * FROM teams ORDER BY created_at DESC');
                $teamRows = $stmt->fetchAll();
            } elseif (!empty($actor['team_id'])) {
                $stmt = $pdo->prepare('SELECT * FROM teams WHERE id = :tid');
                $stmt->execute([':tid' => $actor['team_id']]);
                $teamRows = $stmt->fetchAll();
            } else {
                $teamRows = [];
            }

            $teams = [];
            foreach ($teamRows as $t) {
                $mStmt = $pdo->prepare('SELECT * FROM users WHERE team_id = :tid ORDER BY FIELD(team_role, "owner", "member"), name ASC');
                $mStmt->execute([':tid' => $t['id']]);
                $members = array_map(static fn(array $u) => mapUserPublic($pdo, $u), $mStmt->fetchAll());

                $teams[] = [
                    'id' => (string)$t['id'],
                    'name' => (string)$t['name'],
                    'ownerUserId' => (string)$t['owner_user_id'],
                    'sharedAiCredits' => (int)$t['shared_ai_credits'],
                    'maxMembers' => (int)$t['max_members'],
                    'members' => $members,
                    'createdAt' => (string)$t['created_at'],
                ];
            }

            sendJson(['ok' => true, 'teams' => $teams]);
            break;
        }

        case 'admin_create_team': {
            $actor = requireActiveUser($pdo);
            $isGlobalAdmin = in_array((string)$actor['role'], ['super_admin', 'admin'], true);
            $settings = getSystemSettingsMap($pdo);
            $canUserCreateTeam = !empty($settings['planConfigs'][$actor['plan_level']]['allowTeams']);

            if (!$isGlobalAdmin && !$canUserCreateTeam) {
                sendJson(['ok' => false, 'error' => 'Вашият план не позволява създаване на екипи.'], 403);
            }

            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $teamName = trim((string)($input['name'] ?? ''));
            $ownerId = $isGlobalAdmin && !empty($input['ownerUserId'])
                ? trim((string)$input['ownerUserId'])
                : (string)$actor['id'];
            $initialCredits = $isGlobalAdmin ? max(0, (int)($input['sharedAiCredits'] ?? 0)) : 0;
            $maxMembers = max(2, min(100, (int)($input['maxMembers'] ?? 10)));

            if ($teamName === '') {
                sendJson(['ok' => false, 'error' => 'Името на екипа / агенцията е задължително.'], 400);
            }

            $teamId = 'team_' . time() . '_' . bin2hex(random_bytes(3));
            $ins = $pdo->prepare(
                'INSERT INTO teams (id, name, owner_user_id, shared_ai_credits, max_members)
                 VALUES (:id, :name, :owner, :credits, :maxm)'
            );
            $ins->execute([
                ':id' => $teamId,
                ':name' => $teamName,
                ':owner' => $ownerId,
                ':credits' => $initialCredits,
                ':maxm' => $maxMembers,
            ]);

            $updOwner = $pdo->prepare(
                'UPDATE users SET team_id = :tid, team_role = "owner", team_credit_limit = 0, team_credits_used = 0 WHERE id = :uid'
            );
            $updOwner->execute([':tid' => $teamId, ':uid' => $ownerId]);

            logAudit($pdo, $actor, 'team_created', $teamId, "Екип: {$teamName}, Мениджър: {$ownerId}");
            sendJson(['ok' => true, 'teamId' => $teamId]);
            break;
        }

        case 'admin_add_team_credits': {
            $actor = requireRoles($pdo, ['super_admin', 'admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $teamId = trim((string)($input['teamId'] ?? ''));
            $delta = (int)($input['delta'] ?? 0);
            $reason = trim((string)($input['reason'] ?? 'Зареждане на фирмен пул кредити'));

            $stmt = $pdo->prepare('SELECT * FROM teams WHERE id = :id');
            $stmt->execute([':id' => $teamId]);
            $team = $stmt->fetch();
            if (!$team) {
                sendJson(['ok' => false, 'error' => 'Екипът не е намерен.'], 404);
            }

            $nextCredits = max(0, (int)$team['shared_ai_credits'] + $delta);
            $pdo->prepare('UPDATE teams SET shared_ai_credits = :c WHERE id = :id')
                ->execute([':c' => $nextCredits, ':id' => $teamId]);

            $pdo->prepare(
                'INSERT INTO credit_ledger (team_id, actor_user_id, delta, source_type, reason)
                 VALUES (:tid, :aid, :delta, "team_pool_admin", :reason)'
            )->execute([
                ':tid' => $teamId,
                ':aid' => $actor['id'],
                ':delta' => $delta,
                ':reason' => $reason,
            ]);

            logAudit($pdo, $actor, 'team_credits_updated', $teamId, "Кредити: {$delta} ({$reason})");
            sendJson(['ok' => true, 'sharedAiCredits' => $nextCredits]);
            break;
        }

        case 'team_manage_member': {
            $actor = requireActiveUser($pdo);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $teamId = trim((string)($input['teamId'] ?? ''));
            $memberEmail = mb_strtolower(trim((string)($input['email'] ?? '')));
            $memberUserId = trim((string)($input['userId'] ?? ''));
            $subAction = trim((string)($input['subAction'] ?? 'upsert'));
            $creditLimit = max(0, (int)($input['creditLimit'] ?? 0));

            $tStmt = $pdo->prepare('SELECT * FROM teams WHERE id = :id');
            $tStmt->execute([':id' => $teamId]);
            $team = $tStmt->fetch();
            if (!$team) {
                sendJson(['ok' => false, 'error' => 'Екипът не е намерен.'], 404);
            }

            $isGlobalAdmin = in_array((string)$actor['role'], ['super_admin', 'admin'], true);
            $isTeamOwner = (string)$team['owner_user_id'] === (string)$actor['id'];
            if (!$isGlobalAdmin && !$isTeamOwner) {
                sendJson(['ok' => false, 'error' => 'Само мениджърът на екипа или администратор може да управлява членовете.'], 403);
            }

            if ($memberUserId !== '') {
                $uStmt = $pdo->prepare('SELECT * FROM users WHERE id = :id');
                $uStmt->execute([':id' => $memberUserId]);
            } else {
                $uStmt = $pdo->prepare('SELECT * FROM users WHERE email = :email');
                $uStmt->execute([':email' => $memberEmail]);
            }
            $member = $uStmt->fetch();
            if (!$member) {
                sendJson(['ok' => false, 'error' => 'Потребителят не е намерен в системата.'], 404);
            }

            if ($subAction === 'remove') {
                if ((string)$member['id'] === (string)$team['owner_user_id']) {
                    sendJson(['ok' => false, 'error' => 'Не можете да премахнете мениджъра на екипа.'], 400);
                }
                $pdo->prepare(
                    'UPDATE users SET team_id = NULL, team_role = NULL, team_credit_limit = 0, team_credits_used = 0 WHERE id = :id'
                )->execute([':id' => $member['id']]);
                logAudit($pdo, $actor, 'team_member_removed', $teamId, (string)$member['email']);
                sendJson(['ok' => true]);
            }

            $roleInTeam = ((string)$member['id'] === (string)$team['owner_user_id']) ? 'owner' : 'member';
            $pdo->prepare(
                'UPDATE users SET team_id = :tid, team_role = :trole, team_credit_limit = :lim WHERE id = :id'
            )->execute([
                ':tid' => $teamId,
                ':trole' => $roleInTeam,
                ':lim' => $creditLimit,
                ':id' => $member['id'],
            ]);

            logAudit($pdo, $actor, 'team_member_updated', $teamId, "{$member['email']} -> лимит {$creditLimit}");
            sendJson(['ok' => true]);
            break;
        }

        // =========================================================================
        // СИСТЕМНИ НАСТРОЙКИ
        // =========================================================================

        case 'get_system_settings': {
            sendJson([
                'ok' => true,
                'settings' => getSystemSettingsMap($pdo),
            ]);
            break;
        }

        case 'admin_update_system_settings': {
            $actor = requireRoles($pdo, ['super_admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);

            if (array_key_exists('requireAdminApproval', $input)) {
                $val = !empty($input['requireAdminApproval']) ? '1' : '0';
                $pdo->prepare(
                    'INSERT INTO system_settings (setting_key, setting_value) VALUES ("require_admin_approval", :v)
                     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)'
                )->execute([':v' => $val]);
            }

            if (isset($input['planConfigs']) && is_array($input['planConfigs'])) {
                $current = getSystemSettingsMap($pdo)['planConfigs'];
                $merged = array_replace_recursive($current, $input['planConfigs']);
                $pdo->prepare(
                    'INSERT INTO system_settings (setting_key, setting_value) VALUES ("plan_configs", :v)
                     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)'
                )->execute([':v' => json_encode($merged, JSON_UNESCAPED_UNICODE)]);
            }

            logAudit($pdo, $actor, 'system_settings_updated');
            sendJson([
                'ok' => true,
                'settings' => getSystemSettingsMap($pdo),
            ]);
            break;
        }

        // =========================================================================
        // КАЧВАНЕ НА ФАЙЛОВЕ
        // =========================================================================

        case 'upload_glb': {
            requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $file = $_FILES['file'] ?? $_FILES['glbFile'] ?? null;
            if (!is_array($file)) {
                sendJson(['ok' => false, 'error' => 'Не е избран .glb файл.'], 400);
            }
            $url = saveUploadedFile($file, 'models', ['glb']);
            sendJson(['ok' => true, 'url' => $url, 'fileName' => basename($url)]);
            break;
        }

        case 'upload_wall_glb': {
            $actor = requireRoles($pdo, ['super_admin', 'admin']);
            $file = $_FILES['file'] ?? $_FILES['glbFile'] ?? null;
            if (!is_array($file)) {
                sendJson(['ok' => false, 'error' => 'Не е избран .glb файл за стените.'], 400);
            }
            $url = saveUploadedFile($file, 'walls', ['glb']);
            logAudit($pdo, $actor, 'wall_glb_uploaded', null, basename($url));
            sendJson(['ok' => true, 'url' => $url, 'fileName' => (string)($file['name'] ?? basename($url))]);
            break;
        }

        case 'upload_preview': {
            requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $file = $_FILES['file'] ?? $_FILES['previewFile'] ?? null;
            if (!is_array($file)) {
                sendJson(['ok' => false, 'error' => 'Не е избрано превю изображение.'], 400);
            }
            $url = saveUploadedFile($file, 'previews', ['png', 'jpg', 'jpeg', 'webp']);
            sendJson(['ok' => true, 'url' => $url, 'fileName' => basename($url)]);
            break;
        }

        case 'upload_texture': {
            requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $file = $_FILES['file'] ?? null;
            if (!is_array($file)) {
                sendJson(['ok' => false, 'error' => 'Не е избрано изображение за текстура.'], 400);
            }
            $url = saveUploadedFile($file, 'textures', ['png', 'jpg', 'jpeg', 'webp']);
            sendJson(['ok' => true, 'url' => $url, 'fileName' => basename($url)]);
            break;
        }

        case 'upload_floorplan': {
            $file = $_FILES['file'] ?? null;
            if (!is_array($file)) {
                sendJson(['ok' => false, 'error' => 'Не е избрана снимка на плана.'], 400);
            }
            $url = saveUploadedFile($file, 'floorplans', ['png', 'jpg', 'jpeg', 'webp']);
            sendJson(['ok' => true, 'url' => $url, 'fileName' => basename($url)]);
            break;
        }

        // =========================================================================
        // PBR ТЕКСТУРИ
        // =========================================================================

        case 'list_textures': {
            $stmt = $pdo->query('SELECT * FROM textures ORDER BY created_at DESC, name ASC');
            $rows = $stmt->fetchAll();
            sendJson(['ok' => true, 'textures' => array_map('mapTextureRow', $rows)]);
            break;
        }

        case 'create_texture':
        case 'update_texture': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);

            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($input)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни за текстурата.'], 400);
            }

            $id = trim((string)($input['id'] ?? ''));
            if ($id === '') {
                $id = 'tex_' . time() . '_' . bin2hex(random_bytes(3));
            }

            $stmtExisting = $pdo->prepare('SELECT * FROM textures WHERE id = :id');
            $stmtExisting->execute([':id' => $id]);
            $existingRow = $stmtExisting->fetch();

            if ($action === 'update_texture' && !$existingRow) {
                sendJson(['ok' => false, 'error' => 'Текстурата за редакция не е намерена.'], 404);
            }

            $name = array_key_exists('name', $input) ? trim((string)$input['name']) : ($existingRow['name'] ?? '');
            if ($name === '') {
                sendJson(['ok' => false, 'error' => 'Името на текстурата е задължително.'], 400);
            }

            $sku = array_key_exists('sku', $input)
                ? (trim((string)$input['sku']) !== '' ? trim((string)$input['sku']) : null)
                : ($existingRow['sku'] ?? null);

            $category = array_key_exists('category', $input) && trim((string)$input['category']) !== ''
                ? trim((string)$input['category'])
                : ($existingRow['category'] ?? 'floor');

            $color = array_key_exists('color', $input)
                ? (trim((string)$input['color']) !== '' ? trim((string)$input['color']) : null)
                : ($existingRow['color'] ?? null);

            $finish = array_key_exists('finish', $input)
                ? (trim((string)$input['finish']) !== '' ? trim((string)$input['finish']) : null)
                : ($existingRow['finish'] ?? null);

            $tagsJson = array_key_exists('tags', $input)
                ? encodeTags($input['tags'])
                : ($existingRow['tags_json'] ?? '[]');

            $mapUrl = array_key_exists('mapUrl', $input)
                ? trim((string)$input['mapUrl'])
                : ($existingRow['map_url'] ?? '');
            if ($mapUrl === '') {
                sendJson(['ok' => false, 'error' => 'Файлът (URL) на текстурата е задължителен.'], 400);
            }

            $tileWidthM = array_key_exists('tileWidthM', $input)
                ? max(0.05, min(20.0, (float)$input['tileWidthM']))
                : ($existingRow ? (float)$existingRow['tile_width_m'] : 0.6);

            $tileHeightM = array_key_exists('tileHeightM', $input)
                ? max(0.05, min(20.0, (float)$input['tileHeightM']))
                : ($existingRow ? (float)$existingRow['tile_height_m'] : 0.6);

            $roughness = array_key_exists('roughness', $input)
                ? max(0.0, min(1.0, (float)$input['roughness']))
                : ($existingRow ? (float)$existingRow['roughness'] : 0.5);

            $metalness = array_key_exists('metalness', $input)
                ? max(0.0, min(1.0, (float)$input['metalness']))
                : ($existingRow ? (float)$existingRow['metalness'] : 0.05);

            $isActive = array_key_exists('isActive', $input)
                ? (!empty($input['isActive']) ? 1 : 0)
                : ($existingRow ? (int)$existingRow['is_active'] : 1);

            $isPremium = array_key_exists('isPremium', $input)
                ? (!empty($input['isPremium']) ? 1 : 0)
                : ($existingRow ? (int)($existingRow['is_premium'] ?? 0) : 0);

            if ($existingRow) {
                $sql = 'UPDATE textures SET
                            name = :name, sku = :sku, category = :category,
                            color = :color, finish = :finish, tags_json = :tags_json,
                            map_url = :map_url, tile_width_m = :tile_width_m, tile_height_m = :tile_height_m,
                            roughness = :roughness, metalness = :metalness,
                            is_active = :is_active, is_premium = :is_premium
                        WHERE id = :id';
            } else {
                $sql = 'INSERT INTO textures (
                            id, name, sku, category, color, finish, tags_json,
                            map_url, tile_width_m, tile_height_m, roughness, metalness,
                            is_active, is_premium
                        ) VALUES (
                            :id, :name, :sku, :category, :color, :finish, :tags_json,
                            :map_url, :tile_width_m, :tile_height_m, :roughness, :metalness,
                            :is_active, :is_premium
                        )';
            }

            $stmt = $pdo->prepare($sql);
            $stmt->execute([
                ':id' => $id,
                ':name' => $name,
                ':sku' => $sku,
                ':category' => $category,
                ':color' => $color,
                ':finish' => $finish,
                ':tags_json' => $tagsJson,
                ':map_url' => $mapUrl,
                ':tile_width_m' => $tileWidthM,
                ':tile_height_m' => $tileHeightM,
                ':roughness' => $roughness,
                ':metalness' => $metalness,
                ':is_active' => $isActive,
                ':is_premium' => $isPremium,
            ]);

            $stmtAfter = $pdo->prepare('SELECT * FROM textures WHERE id = :id');
            $stmtAfter->execute([':id' => $id]);
            $savedRow = $stmtAfter->fetch();

            logAudit($pdo, $actor, $existingRow ? 'texture_updated' : 'texture_created', $id, $name);
            sendJson(['ok' => true, 'texture' => mapTextureRow($savedRow)]);
            break;
        }

        case 'delete_texture': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $id = trim((string)($input['id'] ?? $_POST['id'] ?? ''));

            $stmt = $pdo->prepare('SELECT * FROM textures WHERE id = :id');
            $stmt->execute([':id' => $id]);
            $row = $stmt->fetch();
            if (!$row) {
                sendJson(['ok' => false, 'error' => 'Текстурата не е намерена.'], 404);
            }

            deleteFileByUrlIfLocal($row['map_url'] ?? null);
            $pdo->prepare('DELETE FROM textures WHERE id = :id')->execute([':id' => $id]);
            logAudit($pdo, $actor, 'texture_deleted', $id, (string)$row['name']);
            sendJson(['ok' => true, 'deletedId' => $id]);
            break;
        }

        // =========================================================================
        // 3D МОДЕЛИ В КАТАЛОГА
        // =========================================================================

        case 'list_models': {
            $stmt = $pdo->query('SELECT * FROM models ORDER BY created_at DESC, name ASC');
            $rows = $stmt->fetchAll();
            sendJson(['ok' => true, 'models' => array_map('mapModelRow', $rows)]);
            break;
        }

        case 'create_model':
        case 'update_model':
        case 'save_model': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);

            $rawModel = $_POST['model'] ?? null;
            if (!is_string($rawModel) || $rawModel === '') {
                $input = json_decode(file_get_contents('php://input') ?: '{}', true);
                $modelData = is_array($input['model'] ?? null) ? $input['model'] : $input;
            } else {
                $modelData = json_decode($rawModel, true);
            }

            if (!is_array($modelData)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни за модела.'], 400);
            }

            $id = trim((string)($modelData['id'] ?? ''));
            if ($id === '') {
                $id = 'mdl_' . time() . '_' . bin2hex(random_bytes(3));
            }

            $stmtExisting = $pdo->prepare('SELECT * FROM models WHERE id = :id');
            $stmtExisting->execute([':id' => $id]);
            $existingRow = $stmtExisting->fetch();

            if ($action === 'update_model' && !$existingRow) {
                sendJson(['ok' => false, 'error' => 'Моделът за редакция не е намерен.'], 404);
            }

            $name = array_key_exists('name', $modelData) ? trim((string)$modelData['name']) : ($existingRow['name'] ?? '');
            if ($name === '') {
                sendJson(['ok' => false, 'error' => 'Името на модела е задължително.'], 400);
            }

            $sku = array_key_exists('sku', $modelData)
                ? (trim((string)$modelData['sku']) !== '' ? trim((string)$modelData['sku']) : null)
                : ($existingRow['sku'] ?? null);

            $brand = array_key_exists('brand', $modelData)
                ? (trim((string)$modelData['brand']) !== '' ? trim((string)$modelData['brand']) : null)
                : ($existingRow['brand'] ?? null);

            $series = array_key_exists('series', $modelData)
                ? (trim((string)$modelData['series']) !== '' ? trim((string)$modelData['series']) : null)
                : ($existingRow['series'] ?? null);

            $electricalType = array_key_exists('electricalType', $modelData)
                ? (trim((string)$modelData['electricalType']) !== '' ? trim((string)$modelData['electricalType']) : null)
                : ($existingRow['electrical_type'] ?? null);

            $category = array_key_exists('category', $modelData) && trim((string)$modelData['category']) !== ''
                ? trim((string)$modelData['category'])
                : ($existingRow['category'] ?? 'sofas');

            $color = array_key_exists('color', $modelData)
                ? (trim((string)$modelData['color']) !== '' ? trim((string)$modelData['color']) : null)
                : ($existingRow['color'] ?? null);

            $material = array_key_exists('material', $modelData)
                ? (trim((string)$modelData['material']) !== '' ? trim((string)$modelData['material']) : null)
                : ($existingRow['material'] ?? null);

            $style = array_key_exists('style', $modelData)
                ? (trim((string)$modelData['style']) !== '' ? trim((string)$modelData['style']) : null)
                : ($existingRow['style'] ?? null);

            $tagsJson = array_key_exists('tags', $modelData)
                ? encodeTags($modelData['tags'])
                : ($existingRow['tags_json'] ?? '[]');

            if (array_key_exists('changeableMaterialSlots', $modelData)) {
                $slotsJson = encodeMaterialSlots($modelData['changeableMaterialSlots']);
            } elseif (array_key_exists('changeable_material_slots', $modelData)) {
                $slotsJson = encodeMaterialSlots($modelData['changeable_material_slots']);
            } else {
                $slotsJson = $existingRow['changeable_material_slots'] ?? null;
            }

            if (array_key_exists('materialSlotLabels', $modelData)) {
                $slotLabelsJson = encodeMaterialSlotLabels($modelData['materialSlotLabels']);
            } elseif (array_key_exists('material_slot_labels', $modelData)) {
                $slotLabelsJson = encodeMaterialSlotLabels($modelData['material_slot_labels']);
            } else {
                $slotLabelsJson = $existingRow['material_slot_labels'] ?? null;
            }

            $dims = is_array($modelData['dimensionsCm'] ?? null) ? $modelData['dimensionsCm'] : [];
            $widthCm = isset($dims['width']) ? max(1, (int)$dims['width']) : ($existingRow ? (int)$existingRow['width_cm'] : 100);
            $heightCm = isset($dims['height']) ? max(1, (int)$dims['height']) : ($existingRow ? (int)$existingRow['height_cm'] : 100);
            $depthCm = isset($dims['depth']) ? max(1, (int)$dims['depth']) : ($existingRow ? (int)$existingRow['depth_cm'] : 100);

            $scaleMode = array_key_exists('scaleMode', $modelData)
                ? trim((string)$modelData['scaleMode'])
                : ($existingRow['scale_mode'] ?? 'fixed');
            if (!in_array($scaleMode, ['fixed', 'constrained', 'free'], true)) {
                $scaleMode = 'fixed';
            }

            $constraintsJson = $existingRow['scale_constraints'] ?? ($existingRow['scale_constraints_json'] ?? '{}');
            if (array_key_exists('scaleConstraints', $modelData)) {
                $constraintsJson = is_array($modelData['scaleConstraints'])
                    ? json_encode($modelData['scaleConstraints'], JSON_UNESCAPED_UNICODE)
                    : '{}';
            }

            $isActive = array_key_exists('isActive', $modelData)
                ? (!empty($modelData['isActive']) ? 1 : 0)
                : ($existingRow ? (int)$existingRow['is_active'] : 1);

            $isPremium = array_key_exists('isPremium', $modelData)
                ? (!empty($modelData['isPremium']) ? 1 : 0)
                : ($existingRow ? (int)($existingRow['is_premium'] ?? 0) : 0);

            $glbUrl = array_key_exists('glbUrl', $modelData)
                ? ((string)$modelData['glbUrl'] !== '' ? (string)$modelData['glbUrl'] : null)
                : ($existingRow['glb_url'] ?? null);

            $previewUrl = array_key_exists('previewUrl', $modelData)
                ? ((string)$modelData['previewUrl'] !== '' ? (string)$modelData['previewUrl'] : null)
                : ($existingRow['preview_url'] ?? null);

            if ($existingRow) {
                $sql = 'UPDATE models SET
                            name = :name, sku = :sku, brand = :brand, series = :series,
                            electrical_type = :electrical_type, category = :category,
                            color = :color, material = :material, style = :style, tags_json = :tags_json,
                            changeable_material_slots = :changeable_material_slots,
                            material_slot_labels = :material_slot_labels,
                            width_cm = :width_cm, height_cm = :height_cm, depth_cm = :depth_cm,
                            scale_mode = :scale_mode, scale_constraints = :scale_constraints,
                            glb_url = :glb_url, preview_url = :preview_url,
                            is_active = :is_active, is_premium = :is_premium
                        WHERE id = :id';
            } else {
                $sql = 'INSERT INTO models (
                            id, name, sku, brand, series, electrical_type, category,
                            color, material, style, tags_json,
                            changeable_material_slots, material_slot_labels,
                            width_cm, height_cm, depth_cm,
                            scale_mode, scale_constraints, glb_url, preview_url, is_active, is_premium
                        ) VALUES (
                            :id, :name, :sku, :brand, :series, :electrical_type, :category,
                            :color, :material, :style, :tags_json,
                            :changeable_material_slots, :material_slot_labels,
                            :width_cm, :height_cm, :depth_cm,
                            :scale_mode, :scale_constraints, :glb_url, :preview_url, :is_active, :is_premium
                        )';
            }

            $stmt = $pdo->prepare($sql);
            $stmt->execute([
                ':id' => $id,
                ':name' => $name,
                ':sku' => $sku,
                ':brand' => $brand,
                ':series' => $series,
                ':electrical_type' => $electricalType,
                ':category' => $category,
                ':color' => $color,
                ':material' => $material,
                ':style' => $style,
                ':tags_json' => $tagsJson,
                ':changeable_material_slots' => $slotsJson,
                ':material_slot_labels' => $slotLabelsJson,
                ':width_cm' => $widthCm,
                ':height_cm' => $heightCm,
                ':depth_cm' => $depthCm,
                ':scale_mode' => $scaleMode,
                ':scale_constraints' => $constraintsJson,
                ':glb_url' => $glbUrl,
                ':preview_url' => $previewUrl,
                ':is_active' => $isActive,
                ':is_premium' => $isPremium,
            ]);

            $stmtAfter = $pdo->prepare('SELECT * FROM models WHERE id = :id');
            $stmtAfter->execute([':id' => $id]);
            $savedRow = $stmtAfter->fetch();

            logAudit($pdo, $actor, $existingRow ? 'model_updated' : 'model_created', $id, $name);
            sendJson(['ok' => true, 'model' => mapModelRow($savedRow)]);
            break;
        }

        case 'delete_model': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $id = trim((string)($input['id'] ?? $_POST['id'] ?? ''));

            $stmt = $pdo->prepare('SELECT * FROM models WHERE id = :id');
            $stmt->execute([':id' => $id]);
            $row = $stmt->fetch();
            if (!$row) {
                sendJson(['ok' => false, 'error' => 'Моделът не е намерен.'], 404);
            }

            deleteFileByUrlIfLocal($row['glb_url'] ?? null);
            deleteFileByUrlIfLocal($row['preview_url'] ?? null);
            $pdo->prepare('DELETE FROM models WHERE id = :id')->execute([':id' => $id]);
            logAudit($pdo, $actor, 'model_deleted', $id, (string)$row['name']);
            sendJson(['ok' => true, 'deletedId' => $id]);
            break;
        }

        // =========================================================================
        // ШАБЛОНИ АПАРТАМЕНТИ И ПРОЕКТИ (SCENES)
        // =========================================================================

        case 'list_templates': {
            $stmt = $pdo->query('SELECT * FROM apartment_templates ORDER BY updated_at DESC, name ASC');
            $rows = $stmt->fetchAll();
            sendJson(['ok' => true, 'templates' => array_map('mapTemplateRow', $rows)]);
            break;
        }

        case 'save_template': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $json = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($json)) {
                sendJson(['ok' => false, 'error' => 'Невалидни JSON данни за шаблона.'], 400);
            }

            $id = trim((string)($json['id'] ?? ''));
            if ($id === '') {
                $id = 'tpl_' . time() . '_' . bin2hex(random_bytes(3));
            }
            $name = trim((string)($json['name'] ?? ''));
            if ($name === '') {
                sendJson(['ok' => false, 'error' => 'Името на шаблона е задължително.'], 400);
            }

            $description = isset($json['description']) && trim((string)$json['description']) !== ''
                ? trim((string)$json['description'])
                : null;
            $ceilingHeightM = max(1.5, min(6.0, (float)($json['ceilingHeightM'] ?? 2.65)));
            $defaultThicknessM = max(0.05, min(0.8, (float)($json['defaultThicknessM'] ?? 0.15)));
            $walls = is_array($json['walls'] ?? null) ? $json['walls'] : [];
            $openings = is_array($json['openings'] ?? null) ? $json['openings'] : [];
            $floorZones = is_array($json['floorZones'] ?? null) ? $json['floorZones'] : [];

            $payloadToStore = ['walls' => $walls, 'openings' => $openings, 'floorZones' => $floorZones];
            $wallsJson = json_encode($payloadToStore, JSON_UNESCAPED_UNICODE);

            $sql = 'INSERT INTO apartment_templates (
                        id, name, description, ceiling_height_m, default_thickness_m, walls_json
                    ) VALUES (
                        :id, :name, :description, :ceiling_height_m, :default_thickness_m, :walls_json
                    )
                    ON DUPLICATE KEY UPDATE
                        name = VALUES(name),
                        description = VALUES(description),
                        ceiling_height_m = VALUES(ceiling_height_m),
                        default_thickness_m = VALUES(default_thickness_m),
                        walls_json = VALUES(walls_json)';
            $pdo->prepare($sql)->execute([
                ':id' => $id,
                ':name' => $name,
                ':description' => $description,
                ':ceiling_height_m' => $ceilingHeightM,
                ':default_thickness_m' => $defaultThicknessM,
                ':walls_json' => $wallsJson,
            ]);

            $stmtAfter = $pdo->prepare('SELECT * FROM apartment_templates WHERE id = :id');
            $stmtAfter->execute([':id' => $id]);
            logAudit($pdo, $actor, 'template_saved', $id, $name);
            sendJson(['ok' => true, 'template' => mapTemplateRow($stmtAfter->fetch())]);
            break;
        }

        case 'delete_template': {
            $actor = requireRoles($pdo, ['super_admin', 'admin', 'editor']);
            $json = json_decode(file_get_contents('php://input') ?: '{}', true);
            $id = trim((string)($json['id'] ?? $_POST['id'] ?? ''));
            $pdo->prepare('DELETE FROM apartment_templates WHERE id = :id')->execute([':id' => $id]);
            logAudit($pdo, $actor, 'template_deleted', $id);
            sendJson(['ok' => true, 'deletedId' => $id]);
            break;
        }

        case 'list_scenes': {
            $user = getCurrentAuthUser($pdo);
            if (!$user || ($user['status'] ?? '') !== 'active') {
                sendJson(['ok' => true, 'scenes' => []]);
            }

            $uid = (string)$user['id'];
            $email = mb_strtolower(trim((string)($user['email'] ?? '')));
            $userTeamId = !empty($user['team_id']) ? (string)$user['team_id'] : '';

            if (in_array((string)$user['role'], ['super_admin', 'admin'], true)) {
                $stmt = $pdo->query(
                    'SELECT s.id, s.title, s.user_id, s.team_id, s.updated_at, u.name AS owner_name, u.email AS owner_email
                     FROM scenes s LEFT JOIN users u ON u.id = s.user_id
                     ORDER BY s.updated_at DESC'
                );
            } else {
                $stmt = $pdo->prepare(
                    'SELECT DISTINCT s.id, s.title, s.user_id, s.team_id, s.updated_at, u.name AS owner_name, u.email AS owner_email
                     FROM scenes s
                     LEFT JOIN users u ON u.id = s.user_id
                     LEFT JOIN scene_shares sh ON sh.scene_id = s.id
                     WHERE s.user_id = :uid1
                        OR (:tid1 <> "" AND s.team_id = :tid2)
                        OR sh.shared_with_user_id = :uid2
                        OR LOWER(sh.shared_with_email) = :email
                     ORDER BY s.updated_at DESC'
                );
                $stmt->execute([
                    ':uid1' => $uid,
                    ':tid1' => $userTeamId,
                    ':tid2' => $userTeamId,
                    ':uid2' => $uid,
                    ':email' => $email,
                ]);
            }

            $rows = $stmt->fetchAll();
            $scenes = array_map(static function (array $r) use ($uid, $userTeamId): array {
                $ownerId = $r['user_id'] ? (string)$r['user_id'] : null;
                $sceneTeamId = !empty($r['team_id']) ? (string)$r['team_id'] : null;
                $isTeamProject = $userTeamId !== '' && $sceneTeamId !== null && $userTeamId === $sceneTeamId;
                $isShared = $ownerId !== null && $ownerId !== $uid && !$isTeamProject;
                return [
                    'id' => (string)$r['id'],
                    'title' => (string)$r['title'],
                    'userId' => $ownerId,
                    'teamId' => $sceneTeamId,
                    'ownerName' => $r['owner_name'] ? (string)$r['owner_name'] : null,
                    'ownerEmail' => $r['owner_email'] ? (string)$r['owner_email'] : null,
                    'isShared' => $isShared,
                    'isTeamProject' => $isTeamProject,
                    'sharedByName' => $isShared ? ((string)($r['owner_name'] ?: $r['owner_email'] ?: 'Колега')) : null,
                    'updatedAt' => (string)$r['updated_at'],
                ];
            }, $rows);

            sendJson(['ok' => true, 'scenes' => $scenes]);
            break;
        }

        case 'get_scene': {
            $id = trim((string)($_GET['id'] ?? ''));
            if ($id === '') {
                sendJson(['ok' => false, 'error' => 'Липсва ID на сцената.'], 400);
            }
            $stmt = $pdo->prepare('SELECT * FROM scenes WHERE id = :id');
            $stmt->execute([':id' => $id]);
            $row = $stmt->fetch();
            if (!$row) {
                sendJson(['ok' => false, 'error' => 'Сцената не е намерена.'], 404);
            }

            $authUser = getCurrentAuthUser($pdo);
            $sameTeam = $authUser && !empty($authUser['team_id']) && !empty($row['team_id'])
                && (string)$authUser['team_id'] === (string)$row['team_id'];
            $isShared = $authUser && $row['user_id'] !== null && (string)$row['user_id'] !== (string)$authUser['id'] && !$sameTeam;

            $decoded = json_decode((string)$row['scene_data'], true);
            $objects = [];
            $room = null;
            $walls = null;
            if (is_array($decoded)) {
                if (array_key_exists('objects', $decoded) && is_array($decoded['objects'])) {
                    $objects = $decoded['objects'];
                    $room = $decoded['room'] ?? null;
                    $walls = is_array($decoded['walls'] ?? null) ? $decoded['walls'] : null;
                } else {
                    $objects = $decoded;
                }
            }

            sendJson([
                'ok' => true,
                'scene' => [
                    'id' => $row['id'],
                    'title' => $row['title'],
                    'objects' => $objects,
                    'room' => $room,
                    'walls' => $walls,
                    'updatedAt' => $row['updated_at'],
                    'isShared' => $isShared,
                ],
            ]);
            break;
        }

        case 'save_scene': {
            $user = requireActiveUser($pdo);
            $rawBody = file_get_contents('php://input');
            $json = json_decode($rawBody ?: '{}', true);
            if (!is_array($json)) {
                sendJson(['ok' => false, 'error' => 'Невалидни JSON данни.'], 400);
            }

            $id = trim((string)($json['id'] ?? ''));
            $isNew = $id === '';
            $savedAsCopy = false;

            if ($isNew) {
                $id = 'scn_' . time() . '_' . bin2hex(random_bytes(3));
            } else {
                $chk = $pdo->prepare('SELECT user_id, team_id FROM scenes WHERE id = :id');
                $chk->execute([':id' => $id]);
                $ex = $chk->fetch();
                $sameTeam = !empty($user['team_id']) && !empty($ex['team_id'])
                    && (string)$user['team_id'] === (string)$ex['team_id'];

                if (!$ex) {
                    $isNew = true;
                } elseif (
                    $ex['user_id'] !== null &&
                    (string)$ex['user_id'] !== (string)$user['id'] &&
                    !$sameTeam &&
                    !in_array((string)$user['role'], ['super_admin', 'admin'], true)
                ) {
                    $id = 'scn_' . time() . '_' . bin2hex(random_bytes(3));
                    $isNew = true;
                    $savedAsCopy = true;
                }
            }

            if ($isNew && !in_array((string)$user['role'], ['super_admin', 'admin'], true)) {
                $settings = getSystemSettingsMap($pdo);
                $maxProjects = (int)($settings['planConfigs'][$user['plan_level']]['maxProjects'] ?? 2);
                $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM scenes WHERE user_id = :uid');
                $cntStmt->execute([':uid' => $user['id']]);
                $currentCount = (int)$cntStmt->fetchColumn();
                if ($currentCount >= $maxProjects) {
                    sendJson([
                        'ok' => false,
                        'error' => "Достигнахте лимита от {$maxProjects} проекта за Вашия план. Надградете плана си за повече проекти.",
                    ], 403);
                }
            }

            $title = trim((string)($json['title'] ?? 'Интериорен проект'));
            if ($savedAsCopy && stripos($title, '(копие)') === false) {
                $title .= ' (копие)';
            }

            $objects = is_array($json['objects'] ?? null) ? $json['objects'] : [];
            $room = $json['room'] ?? null;
            $walls = is_array($json['walls'] ?? null) ? $json['walls'] : null;

            $scenePayload = ['objects' => $objects, 'room' => $room];
            if ($walls !== null) {
                $scenePayload['walls'] = $walls;
            }
            $sceneDataJson = json_encode($scenePayload, JSON_UNESCAPED_UNICODE);

            $sql = 'INSERT INTO scenes (id, user_id, team_id, title, scene_data)
                    VALUES (:id, :uid, :tid, :title, :scene_data)
                    ON DUPLICATE KEY UPDATE
                      title = VALUES(title),
                      scene_data = VALUES(scene_data)';
            $pdo->prepare($sql)->execute([
                ':id' => $id,
                ':uid' => $user['id'],
                ':tid' => $user['team_id'] ?? null,
                ':title' => $title,
                ':scene_data' => $sceneDataJson,
            ]);

            sendJson([
                'ok' => true,
                'id' => $id,
                'title' => $title,
                'savedAsCopy' => $savedAsCopy,
            ]);
            break;
        }

        case 'share_scene': {
            $user = requireActiveUser($pdo);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            if (!is_array($input)) {
                sendJson(['ok' => false, 'error' => 'Невалидни данни.'], 400);
            }

            $sceneId = trim((string)($input['sceneId'] ?? ''));
            $targetEmail = mb_strtolower(trim((string)($input['email'] ?? '')));

            if ($sceneId === '' || !filter_var($targetEmail, FILTER_VALIDATE_EMAIL)) {
                sendJson(['ok' => false, 'error' => 'Въведете валиден имейл адрес.'], 400);
            }
            if ($targetEmail === mb_strtolower(trim((string)($user['email'] ?? '')))) {
                sendJson(['ok' => false, 'error' => 'Не можете да споделите проекта със собствения си имейл.'], 400);
            }

            $scStmt = $pdo->prepare('SELECT id, user_id, title FROM scenes WHERE id = :id LIMIT 1');
            $scStmt->execute([':id' => $sceneId]);
            $sceneRow = $scStmt->fetch();
            if (!$sceneRow) {
                sendJson(['ok' => false, 'error' => 'Проектът не е намерен. Първо го запазете в облака.'], 404);
            }

            $isAdmin = in_array((string)$user['role'], ['super_admin', 'admin'], true);
            if (!$isAdmin && (string)$sceneRow['user_id'] !== (string)$user['id']) {
                sendJson(['ok' => false, 'error' => 'Можете да споделяте само собствени проекти.'], 403);
            }

            $recStmt = $pdo->prepare('SELECT id, name FROM users WHERE LOWER(email) = :email LIMIT 1');
            $recStmt->execute([':email' => $targetEmail]);
            $recipient = $recStmt->fetch();
            $recipientId = $recipient ? (string)$recipient['id'] : null;

            $ins = $pdo->prepare(
                'INSERT INTO scene_shares (scene_id, owner_user_id, shared_with_user_id, shared_with_email)
                 VALUES (:sid, :owner, :rec_id, :email)
                 ON DUPLICATE KEY UPDATE shared_with_user_id = VALUES(shared_with_user_id)'
            );
            $ins->execute([
                ':sid' => $sceneId,
                ':owner' => (string)$user['id'],
                ':rec_id' => $recipientId,
                ':email' => $targetEmail,
            ]);

            if (function_exists('mail')) {
                try {
                    $appUrl = getBaseUrl();
                    $subject = '=?UTF-8?B?' . base64_encode('Споделен 3D интериорен проект: ' . $sceneRow['title']) . '?=';
                    $mailBody = "Здравейте,\n\n"
                        . "{$user['name']} ({$user['email']}) сподели с Вас 3D интериорен проект „{$sceneRow['title']}“.\n"
                        . "Влезте в профила си на {$appUrl} и отворете проекта от менюто „Облачни проекти“.\n";
                    @mail($targetEmail, $subject, $mailBody, "Content-Type: text/plain; charset=UTF-8\r\n");
                } catch (Throwable) {
                    // Хостингът може да има забранена mail() функция — споделянето в базата вече е записано
                }
            }

            logAudit($pdo, $user, 'scene_shared', $sceneId, "Споделено с: {$targetEmail}");

            $msg = $recipient
                ? "Проектът е споделен с {$recipient['name']} ({$targetEmail})."
                : "Проектът е споделен с {$targetEmail}. Ще се появи автоматично при вход с този имейл.";

            sendJson(['ok' => true, 'message' => $msg]);
            break;
        }

        case 'delete_scene': {
            $user = requireActiveUser($pdo);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $id = trim((string)($input['id'] ?? $_POST['id'] ?? ''));
            if ($id === '') {
                sendJson(['ok' => false, 'error' => 'Липсва ID на проекта.'], 400);
            }

            $stmt = $pdo->prepare('SELECT id, user_id, title FROM scenes WHERE id = :id');
            $stmt->execute([':id' => $id]);
            $row = $stmt->fetch();
            if (!$row) {
                sendJson(['ok' => false, 'error' => 'Проектът не е намерен.'], 404);
            }

            $isAdmin = in_array((string)$user['role'], ['super_admin', 'admin'], true);
            if (!$isAdmin && (string)$row['user_id'] !== (string)$user['id']) {
                sendJson(['ok' => false, 'error' => 'Нямате права да изтриете този проект.'], 403);
            }

            $pdo->prepare('DELETE FROM scene_shares WHERE scene_id = :id')->execute([':id' => $id]);
            $pdo->prepare('DELETE FROM scenes WHERE id = :id')->execute([':id' => $id]);
            logAudit($pdo, $user, 'scene_deleted', $id, (string)$row['title']);
            sendJson(['ok' => true, 'deletedId' => $id]);
            break;
        }

        case 'admin_delete_scene': {
            $actor = requireRoles($pdo, ['super_admin', 'admin']);
            $input = json_decode(file_get_contents('php://input') ?: '{}', true);
            $id = trim((string)($input['id'] ?? ''));
            if ($id === '') {
                sendJson(['ok' => false, 'error' => 'Липсва ID на проекта.'], 400);
            }
            $pdo->prepare('DELETE FROM scene_shares WHERE scene_id = :id')->execute([':id' => $id]);
            $pdo->prepare('DELETE FROM scenes WHERE id = :id')->execute([':id' => $id]);
            logAudit($pdo, $actor, 'admin_deleted_scene', $id);
            sendJson(['ok' => true, 'deletedId' => $id]);
            break;
        }

        default: {
            sendJson([
                'ok' => false,
                'error' => 'Непознато действие (action): ' . $action,
            ], 400);
            break;
        }
    }
} catch (Throwable $e) {
    sendJson([
        'ok' => false,
        'error' => 'Сървърна грешка: ' . $e->getMessage(),
    ], 500);
}