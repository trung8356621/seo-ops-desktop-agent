<?php

/**
 * One call of the real SEO-OPS code (ContentPlanningWorkflowProvider, industry/facts…) for the business facts E2E.
 * Reads {"op": "seed" | "clean" | "call", "action", "method", "input"} from STDIN and prints {"status", "body"}.
 * Works only on throwaway databases whose names end in _test (BF_CORE_DB, BF_SEO_DB). SYNTHETIC data, no AI, no WordPress.
 */

declare(strict_types=1);

use App\Api\ExternalAgent\Contracts\ExternalAgentManagerActor;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\DB;

const SITES = [5, 7];
const OWNER = 1;

$client = dirname(__DIR__, 3).'/client';
$dbs = ['mysql' => (string) getenv('BF_CORE_DB'), 'omi_seo_ai' => (string) getenv('BF_SEO_DB')];
foreach ($dbs as $name) {
    if (! str_ends_with($name, '_test')) {
        fwrite(STDERR, "Refused: the database name must end in _test.\n");
        exit(2);
    }
}
// Before the application starts: some providers read settings from the database while booting.
$env = ['DB_CONNECTION' => 'mysql', 'CACHE_STORE' => 'array', 'CACHE_DRIVER' => 'array', 'QUEUE_CONNECTION' => 'sync', 'SESSION_DRIVER' => 'array'];
foreach (['DB' => $dbs['mysql'], 'SEO_DB' => $dbs['omi_seo_ai']] as $p => $name) {
    $env += ["{$p}_DRIVER" => 'pgsql', "{$p}_HOST" => getenv('BF_HOST') ?: '127.0.0.1', "{$p}_PORT" => '5432', "{$p}_DATABASE" => $name, "{$p}_USERNAME" => getenv('BF_USER') ?: 'postgres', "{$p}_PASSWORD" => (string) getenv('BF_PASSWORD')];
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
    Config::set("database.connections.{$connection}", ['driver' => 'pgsql', 'host' => getenv('BF_HOST') ?: '127.0.0.1', 'port' => 5432, 'username' => getenv('BF_USER') ?: 'postgres', 'password' => (string) getenv('BF_PASSWORD'), 'charset' => 'utf8', 'prefix' => '', 'search_path' => 'public', 'sslmode' => 'prefer', 'database' => $name]);
    DB::purge($connection);
}
Config::set(['database.default' => 'mysql', 'database.core_connection' => 'mysql', 'cache.default' => 'array', 'queue.default' => 'sync', 'session.driver' => 'array']);
Illuminate\Support\Facades\Http::preventStrayRequests();

$in = (array) json_decode((string) stream_get_contents(STDIN), true);
$core = DB::connection('mysql');
$seo = DB::connection('omi_seo_ai');
$clean = static function () use ($core, $seo): void {
    $ids = $seo->table('articles')->whereIn('site_id', SITES)->pluck('id');
    foreach (['article_meta', 'seo_faqs'] as $t) {
        $seo->table($t)->whereIn('article_id', $ids)->delete();
    }
    $seo->table('seo_project_tasks')->whereIn('site_id', SITES)->delete();
    $seo->table('seo_projects')->whereIn('site_id', SITES)->delete();
    $seo->table('articles')->whereIn('id', $ids)->delete();
    if (Illuminate\Support\Facades\Schema::connection('omi_seo_ai')->hasTable('seo_business_fact_sites')) {
        $seo->table('seo_business_fact_sites')->whereIn('site_id', SITES)->delete();
        $seo->table('seo_business_fact_versions')->where('account_owner_id', OWNER)->delete();
    }
    $core->table('sites')->whereIn('id', SITES)->delete();
    $core->table('users')->where('id', OWNER)->delete();
};

if (($in['op'] ?? '') === 'clean') {
    $clean();
    exit(print '{"status":200,"body":{}}');
}
if (($in['op'] ?? '') === 'seed') {
    (require dirname($client).'/addons/ai-prompt/database/migrations/2026_12_31_100000_create_seo_business_fact_tables.php')->up();
    $clean();
    $at = ['created_at' => now(), 'updated_at' => now()->subHour()];
    $core->table('users')->insert(['id' => OWNER, 'name' => 'Owner (fake)', 'email' => 'owner-e2e@example.test', 'password' => 'x'] + $at);
    foreach (SITES as $id) {
        $core->table('sites')->insert(['id' => $id, 'user_id' => OWNER, 'domain' => "site{$id}.test"] + $at);
        app(Omnichannel\Addons\AiPrompt\Services\SiteDomainPromptContextService::class)->saveForSite(App\Models\Site::query()->findOrFail($id), ['company_short_identity' => 'Xưởng May Ánh Dương Mẫu', 'short_description' => 'Xưởng may balo túi xách với hơn 10 năm kinh nghiệm.']);
    }
    $say = [
        '<p>Xưởng May Ánh Dương Mẫu có hơn 10 năm kinh nghiệm may balo cho doanh nghiệp.</p>',
        '<p>Chúng tôi nhận đặt tối thiểu 100 sản phẩm, làm mẫu trong 3–5 ngày.</p>',
        '<p>Xưởng nhận từ 300 sản phẩm mỗi mẫu. Sản phẩm được bảo hành 6 tháng.</p>',
        '<p>Xưởng Ánh Dương Mẫu có hơn 20 năm kinh nghiệm. Thời gian sản xuất 15–20 ngày.</p>',
        '<p>Vải dù 600D chống thấm tốt, đường may 8 mũi trên 3 cm.</p>',
        '<p>Anh Bình, thợ rập của xưởng, có 12 năm kinh nghiệm. Giá giảm cho đơn từ 1.000 sản phẩm.</p>',
    ];
    foreach (['2027-01-01' => 5, '2026-12-01' => 7] as $month => $site) {
        $project = $seo->table('seo_projects')->insertGetId(['site_id' => $site, 'user_id' => OWNER, 'name' => "Kế hoạch {$month}", 'status' => 'pending', 'month' => $month] + $at);
        for ($i = 0; $i < 60; $i++) {
            $n = $i % count($say);
            $article = $seo->table('articles')->insertGetId(['site_id' => $site, 'user_id' => OWNER, 'title' => ['Kinh nghiệm may balo', 'Đặt túi canvas in logo', 'Balo quà tặng nhân viên', 'Quy trình may túi', 'Chọn vải cho balo', 'Thợ rập kể chuyện nghề'][$n].' '.($i + 1), 'slug' => "bai-{$site}-{$i}", 'status' => 'draft', 'body' => '<p>Mở bài về balo.</p><h2>Về xưởng may</h2>'.$say[$n]] + $at);
            $seo->table('seo_project_tasks')->insert(['project_id' => $project, 'site_id' => $site, 'type' => 'create', 'post_type' => 'post', 'status' => 'completed', 'title' => "Bài {$i}", 'keyword' => "balo {$i}", 'source_content' => "balo {$i}", 'article_id' => $article, 'target_date' => $month] + $at);
            if ($n === 0) {
                $seo->table('seo_faqs')->insert(['article_id' => $article, 'question' => 'Xưởng Ánh Dương Mẫu bảo hành bao lâu?', 'answer' => 'Xưởng bảo hành 12 tháng cho đường may.', 'sort_order' => 1] + $at);
            }
        }
    }
    // For the assisted setup: contacts that tie the two websites together, and pages SEO-OPS only has the address of.
    if (($in['assist'] ?? false) === true) {
        foreach ([5 => '46 Đường Số 3, Phường Mẫu', 7 => 'Số 46/1, Đường Số 3, Phường Mẫu'] as $site => $address) {
            app(Omnichannel\Addons\AiPrompt\Services\SiteDomainPromptContextService::class)->saveForSite(App\Models\Site::query()->findOrFail($site), ['company_short_identity' => 'Xưởng May Ánh Dương Mẫu', 'short_description' => 'Xưởng may balo túi xách với hơn 10 năm kinh nghiệm.', 'address' => $address, 'emails' => [['value' => 'xuong@example.test']]]);
            foreach (['page' => ['gioi-thieu', 'chinh-sach-bao-hanh'], 'product' => ['balo-mau-a']] as $type => $slugs) {
                foreach ($slugs as $slug) {
                    $id = $seo->table('articles')->insertGetId(['site_id' => $site, 'user_id' => OWNER, 'title' => ['gioi-thieu' => 'Giới thiệu', 'chinh-sach-bao-hanh' => 'Chính sách bảo hành', 'balo-mau-a' => 'Balo mẫu A'][$slug], 'slug' => $slug, 'status' => 'publish', 'body' => ''] + $at);
                    foreach (['wp_post_type' => $type, 'wp_permalink' => "https://site{$site}.test/{$slug}/"] as $key => $value) {
                        $seo->table('article_meta')->insert(['article_id' => $id, 'meta_key' => $key, 'meta_value' => $value] + $at);
                    }
                }
            }
        }
    }
    exit(print '{"status":200,"body":{}}');
}
$out = app(Omnichannel\Addons\ContentProjects\Services\ContentPlanning\ContentPlanningWorkflowProvider::class)
    ->handle('industry', (string) $in['action'], (string) $in['method'], (array) ($in['input'] ?? []), new ExternalAgentManagerActor(OWNER, 1, SITES, 'manager', OWNER));
echo json_encode(['status' => $out['status'], 'body' => $out['body']], JSON_UNESCAPED_UNICODE);
