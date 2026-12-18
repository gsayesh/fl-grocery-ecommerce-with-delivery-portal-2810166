<?php
declare(strict_types=1);

/**
 * Deletes the SQLite database so the next API request re-creates and re-seeds it.
 * Usage: php api/reset.php   (command line only)
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

require __DIR__ . '/db.php';

$cfg = config()['db'];
if ($cfg['driver'] !== 'sqlite') {
    fwrite(STDERR, "reset.php only handles SQLite. For MySQL drop and re-create the tables from schema.mysql.sql.\n");
    exit(1);
}

foreach (['', '-wal', '-shm'] as $suffix) {
    $file = $cfg['sqlite_path'] . $suffix;
    if (is_file($file)) {
        unlink($file);
    }
}
echo "Database removed; it will be re-seeded on the next request.\n";
