<?php

/**
 * One call of the real SEO-OPS code (ContentPlanningWorkflowProvider, foundation/strategy…) for the topic exchange E2E.
 * Reads {"op", …} from STDIN and prints {"status", "body"}. Works only on throwaway databases whose names end in _test
 * (SW_CORE_DB, SW_SEO_DB); "seed" empties the strategies there. SYNTHETIC data, no AI, no WordPress.
 *   seed {sites} · clean · call {action, method, input} · digest (every table but the strategies) · versions
 *   withdraw {site_id} · refuse {site_id} (the database refuses the next revision of it) · allow · ratio {site_id, value}
 */

declare(strict_types=1);

use App\Api\ExternalAgent\Contracts\ExternalAgentManagerActor;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\DB;

const OWNER = 1;

$client = dirname(__DIR__, 3).'/client';
$dbs = ['mysql' => (string) getenv('SW_CORE_DB'), 'omi_seo_ai' => (string) getenv('SW_SEO_DB')];
foreach ($dbs as $name) {
    if (! str_ends_with($name, '_test')) {
        fwrite(STDERR, "Refused: the database name must end in _test.\n");
        exit(2);
    }
}
// Before the application starts: some providers read settings from the database while booting.
$env = ['DB_CONNECTION' => 'mysql', 'CACHE_STORE' => 'array', 'CACHE_DRIVER' => 'array', 'QUEUE_CONNECTION' => 'sync', 'SESSION_DRIVER' => 'array'];
foreach (['DB' => $dbs['mysql'], 'SEO_DB' => $dbs['omi_seo_ai']] as $p => $name) {
    $env += ["{$p}_DRIVER" => 'pgsql', "{$p}_HOST" => '127.0.0.1', "{$p}_PORT" => '5432', "{$p}_DATABASE" => $name, "{$p}_USERNAME" => 'postgres', "{$p}_PASSWORD" => ''];
}
foreach ($env as $k => $v) {
    putenv("{$k}={$v}");
    $_ENV[$k] = $_SERVER[$k] = $v;
}
chdir($client);
require $client.'/vendor/autoload.php';
$app = require $client.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
foreach ($dbs as $connection => $name) {
    Config::set("database.connections.{$connection}", ['driver' => 'pgsql', 'host' => '127.0.0.1', 'port' => 5432, 'username' => 'postgres', 'password' => '', 'charset' => 'utf8', 'prefix' => '', 'search_path' => 'public', 'sslmode' => 'prefer', 'database' => $name]);
    DB::purge($connection);
}
Config::set(['database.default' => 'mysql', 'database.core_connection' => 'mysql', 'cache.default' => 'array', 'queue.default' => 'sync', 'session.driver' => 'array']);
Illuminate\Support\Facades\Http::preventStrayRequests();

$in = (array) json_decode((string) stream_get_contents(STDIN), true);
$core = DB::connection('mysql');
$seo = DB::connection('omi_seo_ai');
$say = static function (int $status, mixed $body): never {
    exit(print json_encode(['status' => $status, 'body' => $body], JSON_UNESCAPED_UNICODE));
};
$ids = $core->table('sites')->where('user_id', OWNER)->orderBy('id')->pluck('id')->map(static fn ($id): int => (int) $id)->all();
$clean = static function () use ($core, $seo, $ids): void {
    $seo->statement('alter table seo_master_strategies drop constraint if exists swap_e2e_refuse');
    foreach (['seo_project_tasks', 'seo_projects', 'articles', 'seo_object_assessments', 'seo_master_strategies', 'seo_site_foundations'] as $t) {
        $seo->table($t)->whereIn('site_id', $ids)->delete();
    }
    $core->table('sites')->whereIn('id', $ids)->delete();
    $core->table('users')->where('id', OWNER)->delete();
};
$at = ['created_at' => now(), 'updated_at' => now()];

switch ($in['op'] ?? '') {
    case 'clean':
        $clean();
        $say(200, []);
    case 'seed':
        // Dated before the migration that creates the table, so a fresh database misses their columns (both check first).
        foreach (['2026_12_08_200000_foundation_rc2_methodology', '2026_12_09_080000_foundation_two_stage'] as $file) {
            (require dirname($client)."/addons/content-projects/database/migrations/{$file}.php")->up();
        }
        $clean();
        $core->table('users')->insert(['id' => OWNER, 'name' => 'Owner (fake)', 'email' => 'owner-swap@example.test', 'password' => 'x'] + $at);
        foreach ($in['sites'] as $s) {
            $core->table('sites')->insert(['id' => $s['site_id'], 'user_id' => OWNER, 'domain' => $s['domain']] + $at);
            $seo->table('seo_site_foundations')->insert(['site_id' => $s['site_id'], 'state' => 'ready', 'industry_context_key' => 'balo', 'group_direction' => $s['direction'], 'group_direction_confirmed_at' => now()] + $at);
            foreach ($s['revisions'] as $r) {
                $seo->table('seo_master_strategies')->insert(['site_id' => $s['site_id'], 'version' => $r['version'], 'status' => $r['status'], 'new_article_ratio' => $r['ratio'], 'body' => json_encode($r['body'], JSON_UNESCAPED_UNICODE), 'provenance' => json_encode(['source' => 'manual']), 'change_note' => $r['note'], 'created_by' => OWNER, 'approved_by' => $r['status'] === 'draft' ? null : OWNER, 'approved_at' => $r['status'] === 'draft' ? null : now()] + $at);
            }
            // Work handed over and keyword links of the first topic of each website: none of it may change.
            $first = $s['revisions'][0]['body']['directions'][0] ?? null;
            if ($first !== null) {
                $project = $seo->table('seo_projects')->insertGetId(['site_id' => $s['site_id'], 'user_id' => OWNER, 'name' => 'Kế hoạch tháng 1', 'status' => 'pending', 'month' => '2027-01-01'] + $at);
                $article = $seo->table('articles')->insertGetId(['site_id' => $s['site_id'], 'user_id' => OWNER, 'title' => $first['name'], 'slug' => 'bai-'.$s['site_id'], 'status' => 'draft', 'body' => '<p>Bài đã viết.</p>'] + $at);
                $seo->table('seo_project_tasks')->insert(['project_id' => $project, 'site_id' => $s['site_id'], 'type' => 'create', 'post_type' => 'post', 'status' => 'completed', 'title' => $first['name'], 'keyword' => $first['name'], 'source_content' => $first['name'], 'article_id' => $article, 'target_date' => '2027-01-05'] + $at);
                foreach ([1, 2, 3] as $n) {
                    $seo->table('seo_object_assessments')->insert(['site_id' => $s['site_id'], 'object_type' => 'keyword', 'object_id' => 880000 + $s['site_id'] * 10 + $n, 'field' => 'strategy_directions', 'value' => json_encode([$first['id']]), 'source' => 'native_manager_plan'] + $at);
                }
            }
        }
        $say(200, []);
    case 'digest':
        $out = [];
        foreach (['mysql' => $core, 'omi_seo_ai' => $seo] as $c => $db) {
            foreach ($db->select("select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1") as $row) {
                if ($row->t !== 'seo_master_strategies') {
                    $out[$c.'.'.$row->t] = $db->selectOne("select count(*) || ':' || md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from \"{$row->t}\" x")->h;
                }
            }
        }
        $say(200, $out);
    case 'versions':
        $say(200, $seo->table('seo_master_strategies')->whereIn('site_id', $ids)->orderBy('site_id')->orderBy('version')->get()->map(static fn (object $r): array => ['site_id' => (int) $r->site_id, 'version' => (int) $r->version, 'status' => $r->status, 'note' => $r->change_note, 'topics' => array_column(array_filter(json_decode($r->body, true)['directions'], static fn (array $d): bool => $d['status'] === 'active'), 'id')])->all());
    case 'withdraw':
        $seo->table('seo_master_strategies')->where('site_id', $in['site_id'])->where('status', 'draft')->update(['status' => 'withdrawn']);
        $say(200, []);
    case 'refuse':
        $site = (int) $in['site_id'];
        $seo->statement("alter table seo_master_strategies add constraint swap_e2e_refuse check (site_id <> {$site} or status <> 'active' or provenance::text not like '%topic_swap%') not valid");
        $say(200, []);
    case 'allow':
        $seo->statement('alter table seo_master_strategies drop constraint if exists swap_e2e_refuse');
        $say(200, []);
    case 'ratio':
        $say(200, app(Omnichannel\Addons\ContentProjects\Services\Foundation\MasterStrategyService::class)->setRatio((int) $in['site_id'], $in['value'], OWNER));
    case 'call':
        try {
            $r = app(Omnichannel\Addons\ContentProjects\Services\ContentPlanning\ContentPlanningWorkflowProvider::class)
                ->handle('foundation', (string) $in['action'], (string) $in['method'], (array) ($in['input'] ?? []), new ExternalAgentManagerActor(OWNER, 1, $ids, 'manager', OWNER));
        } catch (Illuminate\Database\QueryException $e) {
            $say(500, ['message' => 'Server Error', 'cause' => mb_substr($e->getMessage(), 0, 120)]); // what Laravel answers in production
        }
        $say($r['status'], $r['body']);
}
$say(400, []);
