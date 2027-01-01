<?php

/**
 * Data of the Idea acceptance (AG-02 P17 + P11): reads {"op", …} from STDIN, prints JSON. The app itself talks to the real
 * SEO-OPS over HTTP (idea-run-backend.js); this only fills and looks at the databases around it.
 * Works only on throwaway databases whose names end in _test (IR_CORE_DB, IR_SEO_DB). SYNTHETIC data, no AI, no WordPress.
 *   seed → {key} · clean · stores (Ideas of each website) · digest (every table but the bookkeeping of the door)
 *   web-add {site_id, names} (an Idea added on the Web) · plan {site_id, ref} (an Idea taken into a plan) · strategy {site_id} (approved anew)
 *   empty-plan {site_id} · propose {site_id, plan_ref, ref, name} (the real way of an Idea into a plan)
 *   research → {keys} (two Managers of one account, no research yet) · research-rows (sessions, opinions, versions, snapshot hashes)
 *   ledger (proposals and receipts) · refuse-core / allow-core (the core database refuses to note that an action is done)
 */

declare(strict_types=1);

use App\Api\ExternalAgent\ExternalAgentConnectionManager;
use Illuminate\Support\Facades\DB;
use Omnichannel\Addons\ContentProjects\Models\SeoContentPlan;
use Omnichannel\Addons\ContentProjects\Models\SeoContentPlanItem;
use Omnichannel\Addons\ContentProjects\Services\Planning\PlanningIdeaBridge;

const IDS = [1, 2, 3, 4, 5, 6];
const RESEARCH = ['seo_market_research_decisions', 'seo_market_research_links', 'seo_market_research_notices', 'seo_market_research_exports', 'seo_market_research_finding_revisions', 'seo_market_research_findings', 'seo_market_research_imports', 'seo_market_research_sources', 'seo_market_research_snapshots', 'seo_market_research_sessions'];

foreach (['DB_DATABASE', 'SEO_DB_DATABASE'] as $name) {
    if (! str_ends_with((string) getenv($name), '_test')) {
        fwrite(STDERR, "Refused: the database name must end in _test.\n");
        exit(2);
    }
}
$client = dirname(__DIR__, 3).'/client';
chdir($client);
require $client.'/vendor/autoload.php';
$app = require $client.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
Illuminate\Support\Facades\Http::preventStrayRequests();

$in = (array) json_decode((string) stream_get_contents(STDIN), true);
$core = DB::connection('mysql');
$seo = DB::connection('omi_seo_ai');
$at = ['created_at' => now(), 'updated_at' => now()];
$say = static function (mixed $body): never {
    exit(print json_encode($body, JSON_UNESCAPED_UNICODE));
};
$json = static fn (mixed $v): string => (string) json_encode($v, JSON_UNESCAPED_UNICODE);
$clean = static function () use ($core, $seo): void {
    $core->statement('alter table external_agent_run_actions drop constraint if exists ir_e2e_refuse');
    foreach (['external_agent_run_actions', 'external_agent_runs', 'external_agent_connections', 'cache', 'cache_locks'] as $t) {
        $core->table($t)->delete();
    }
    foreach (['seo_content_plan_items', 'seo_content_plans', 'seo_external_agent_receipts', 'seo_content_project_idea_workspaces', 'seo_project_tasks', 'seo_projects', 'seo_master_strategies', 'seo_website_direction_versions', ...RESEARCH, 'seo_business_fact_sites', 'seo_business_fact_versions', 'seo_site_foundations'] as $t) {
        $seo->table($t)->delete();
    }
    $seo->table('seo_industry_skill_catalogs')->where('account_owner_id', 1)->delete();
    $core->table('services')->where('db_connection', 'ir_e2e')->delete();
    $core->table('industry_context_profiles')->where('account_owner_id', 1)->delete();
    $core->table('site_meta')->whereIn('site_id', IDS)->delete();
    $core->table('sites')->whereIn('id', IDS)->delete();
    $core->table('model_has_roles')->where('model_id', 2)->delete();
    $core->table('users')->whereIn('id', [1, 2])->delete();
};
$store = static fn (int $id): array => array_map(static fn (array $n): array => ['ref' => $n['cluster_ref'], 'name' => $n['seed_text']], json_decode((string) ($seo->table('seo_content_project_idea_workspaces')->where('site_id', $id)->value('note_items') ?? '[]'), true) ?: []);

switch ($in['op'] ?? '') {
    case 'clean':
        $clean();
        $say([]);
    case 'seed':
        $clean();
        $core->table('users')->insert(['id' => 1, 'name' => 'Owner (giả)', 'email' => 'owner-ideas@example.test', 'password' => 'x', 'role' => 'owner', 'status' => 'normal'] + $at);
        // The catalog rows that make the application load its addons, as on a real installation.
        foreach (array_filter(explode(',', (string) env('ADDON_DEPLOYMENT_READY_SLUGS', ''))) as $slug) {
            $manifest = json_decode((string) @file_get_contents(dirname($client)."/addons/{$slug}/addon.json"), true);
            if (is_array($manifest) && ! $core->table('services')->where('slug', $slug)->exists()) {
                $core->table('services')->insert(['name' => $manifest['name'], 'slug' => $slug, 'addon_namespace' => $manifest['provider'], 'db_connection' => 'ir_e2e', 'is_active' => true] + $at);
            }
        }
        $industry = $core->table('industry_context_profiles')->insertGetId(['key' => 'balo', 'name' => 'Balo túi xách', 'type' => 'core', 'schema_version' => '1.0', 'context_json' => $json(['industry' => 'Balo túi xách may theo yêu cầu']), 'is_active' => true, 'account_owner_id' => 1] + $at);
        foreach ($in['sites'] as $s) {
            $id = (int) $s['site_id'];
            $core->table('sites')->insert(['id' => $id, 'user_id' => 1, 'domain' => $s['domain'], 'status' => 'active', 'ssl' => 1] + $at);
            App\Models\Site::query()->findOrFail($id)->metas()->create(['meta_key' => 'seo_industry_context_key', 'meta_value' => 'balo']);
            $seo->table('seo_site_foundations')->insert(['site_id' => $id, 'state' => 'ready', 'industry_context_key' => 'balo', 'run_ref' => "fr_e2e_{$id}", 'methodology_version' => Omnichannel\Addons\ContentProjects\Services\Foundation\SiteFoundationService::METHODOLOGY_VERSION, 'unlocked_at' => now(), 'unlocked_by' => 1, 'verified_at' => now(), 'industry_init_state' => 'confirmed', 'industry_core_revision_id' => $industry, 'industry_confirmed_at' => now(), 'group_direction' => $s['direction'], 'group_direction_confirmed_at' => now()] + $at);
            $seo->table('seo_website_direction_versions')->insert(['site_id' => $id, 'industry_context_key' => 'balo', 'version' => 2, 'direction' => $s['direction'], 'period_priorities' => $json($s['priorities']), 'status' => 'active', 'confirmed_by' => 1, 'confirmed_at' => now()] + $at);
            if (($s['topics'] ?? []) !== []) {
                $seo->table('seo_master_strategies')->insert(['site_id' => $id, 'version' => 3, 'status' => 'active', 'body' => $json(['goals' => $s['goals'], 'audiences' => $s['audiences'], 'restrictions' => $s['restrictions'] ?? '', 'directions' => $s['topics']]), 'approved_by' => 1, 'approved_at' => now(), 'created_by' => 1] + $at);
            }
            if (($s['ideas'] ?? []) !== []) {
                app(PlanningIdeaBridge::class)->addManual($id, array_map(static fn (string $n): array => ['seed_text' => $n], $s['ideas']), 1);
            }
        }
        $seo->table('seo_market_research_snapshots')->insert(['ref' => 'mrs_ideas_e2e', 'session_id' => 1, 'owner_user_id' => 1, 'industry_context_key' => 'balo', 'version' => 1, 'site_ids' => $json(IDS), 'research_date' => '2026-12-20', 'schema_version' => 'v1',
            'content' => $json(['approved_at' => '2026-12-23T08:00:00Z', 'sections' => ['opportunities' => ['label' => 'Cơ hội', 'findings' => $in['findings']]]]), 'content_hash' => 'x', 'approved_by' => 1, 'approved_at' => now()] + $at);
        $seo->table('seo_business_fact_versions')->insert(['account_owner_id' => 1, 'business_key' => 'mau', 'name' => 'Xưởng mẫu', 'version' => 1, 'facts' => $json($in['facts']), 'site_ids' => $json(IDS), 'confirmed_by' => 1, 'confirmed_at' => now()] + $at);
        foreach (IDS as $id) {
            $seo->table('seo_business_fact_sites')->insert(['site_id' => $id, 'account_owner_id' => 1, 'business_key' => 'mau'] + $at);
        }
        $say(['key' => app(ExternalAgentConnectionManager::class)->createDesktopManager('E2E', 1)['raw_key']]);
    case 'research':
        foreach (RESEARCH as $t) {
            $seo->table($t)->delete();
        }
        // Research starts only on complete industry knowledge: the three other parts and the semantic catalog.
        foreach (['discovery', 'breakout', 'match'] as $type) {
            $core->table('industry_context_profiles')->insert(['key' => 'balo', 'name' => 'Balo túi xách', 'type' => $type, 'schema_version' => '1.0', 'context_json' => $json(['schema_version' => '1.0', 'items' => []]), 'is_active' => true, 'account_owner_id' => 1] + $at);
        }
        $seo->table('seo_industry_skill_catalogs')->where('industry_context_key', 'balo')->where('account_owner_id', 1)->delete();
        $catalogs = app(Omnichannel\Addons\ContentProjects\Services\Foundation\IndustrySkillCatalogService::class);
        $draft = $catalogs->saveDraft('balo', 1, ['schema_version' => Omnichannel\Addons\ContentProjects\Services\Foundation\IndustrySkillCatalogSchema::VERSION, 'synthesis_mode' => 'semantic', 'nodes' => [['id' => 'n1', 'name' => 'Nhóm chuyên môn', 'topics' => [], 'provenance' => ['sources' => ['core'], 'classification' => ['core']]]]], 1, ['generator' => 'native_semantic', 'synthesis_mode' => 'semantic']);
        $catalogs->activate('balo', (int) $draft['catalog_revision'], 1, 1);
        $core->table('users')->insert(['id' => 2, 'name' => 'Quản lý Hai (giả)', 'email' => 'manager2-research@example.test', 'password' => 'x', 'role' => 'staff', 'parent_id' => 1, 'status' => 'normal'] + $at);
        app(App\Core\Permissions\SeoRoleAssignment::class)->assign(App\Models\User::query()->findOrFail(2), App\Models\User::SEO_ROLE_MANAGER);
        $keys = app(ExternalAgentConnectionManager::class);
        $say(['keys' => [$keys->createDesktopManager('Máy A', 1)['raw_key'], $keys->createDesktopManager('Máy B', 2)['raw_key']]]);
    case 'research-rows':
        $say([
            'sessions' => $seo->table('seo_market_research_sessions')->orderBy('id')->get(['ref', 'status'])->all(),
            'versions' => $seo->table('seo_market_research_finding_revisions')->orderBy('id')->get(['section', 'finding_key', 'revision', 'event', 'statement', 'actor_id'])->all(),
            'snapshots' => $seo->table('seo_market_research_snapshots')->orderBy('id')->get(['ref', 'content_hash'])->map(fn ($r) => (array) $r + ['md5' => md5((string) $seo->table('seo_market_research_snapshots')->where('ref', $r->ref)->value('content'))])->all(),
        ]);
    case 'stores':
        $out = [];
        foreach (IDS as $id) {
            $out[$id] = $store($id);
        }
        $say($out);
    case 'web-add':
        app(PlanningIdeaBridge::class)->addManual((int) $in['site_id'], array_map(static fn (string $n): array => ['seed_text' => $n], $in['names']), 1);
        $say($store((int) $in['site_id']));
    case 'plan':
        $site = (int) $in['site_id'];
        $idea = array_column($store($site), null, 'ref')[$in['ref']];
        $plan = SeoContentPlan::query()->create(['plan_ref' => 'cp_e2e_'.uniqid(), 'site_id' => $site, 'status' => SeoContentPlan::STATUS_CANDIDATES, 'source' => 'planning_v2', 'title' => 'Kế hoạch thử', 'plan_group' => 'new', 'requested_count' => 1, 'rewrite_percent' => 0,
            'article_scope' => SeoContentPlan::SCOPE_OUTSIDE, 'created_by' => 1, 'owner_user_id' => 1, 'meta' => []]);
        $proposal = app(PlanningIdeaBridge::class)->proposalsFromIdeas([['cluster_ref' => $idea['ref'], 'seed_text' => $idea['name']]], $site)[0];
        SeoContentPlanItem::query()->create(['plan_id' => $plan->id, 'state' => SeoContentPlanItem::STATE_IDEA, 'reservation_key' => null] + $proposal);
        $say(['plan_ref' => $plan->plan_ref]);
    case 'empty-plan':
        $say(['plan_ref' => SeoContentPlan::query()->create(['plan_ref' => 'cp_e2e_'.uniqid(), 'site_id' => (int) $in['site_id'], 'status' => SeoContentPlan::STATUS_CANDIDATES, 'source' => 'planning_v2', 'title' => 'Kế hoạch thử', 'plan_group' => 'new', 'requested_count' => 1, 'rewrite_percent' => 0,
            'article_scope' => SeoContentPlan::SCOPE_OUTSIDE, 'created_by' => 1, 'owner_user_id' => 1, 'meta' => ['site_ids' => [(int) $in['site_id']]]])->plan_ref]);
    case 'propose':
        $items = app(PlanningIdeaBridge::class)->proposalsFromIdeas([['cluster_ref' => $in['ref'], 'seed_text' => $in['name']]], (int) $in['site_id']);
        $done = app(Omnichannel\Addons\ContentProjects\Services\Planning\PlanningContentService::class)->addItems(1, $in['plan_ref'], [(int) $in['site_id']], $items, 1);
        $say(['added' => $done['added'], 'rejected' => array_column($done['rejected'], 'reason')]);
    case 'strategy':
        $row = (array) $seo->table('seo_master_strategies')->where('site_id', $in['site_id'])->where('status', 'active')->first();
        $seo->table('seo_master_strategies')->where('id', $row['id'])->update(['status' => 'superseded']);
        unset($row['id']);
        $seo->table('seo_master_strategies')->insert(['version' => $row['version'] + 1] + $row);
        $say([]);
    case 'ledger':
        $say([
            'runs' => $core->table('external_agent_runs')->orderBy('id')->get(['run_ref', 'status', 'level'])->all(),
            'actions' => $core->table('external_agent_run_actions')->orderBy('id')->get(['action_ref', 'status'])->all(),
            'receipts' => $seo->table('seo_external_agent_receipts')->orderBy('id')->get(['action_ref', 'operation', 'state', 'site_id', 'of_action_ref'])->all(),
        ]);
    case 'refuse-core':
        $core->statement("alter table external_agent_run_actions add constraint ir_e2e_refuse check (status <> 'done') not valid");
        $say([]);
    case 'allow-core':
        $core->statement('alter table external_agent_run_actions drop constraint if exists ir_e2e_refuse');
        $say([]);
    case 'digest':
        $out = [];
        foreach (['core' => $core, 'seo' => $seo] as $c => $db) {
            foreach ($db->select("select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1") as $row) {
                if (! in_array($row->t, ['external_agent_runs', 'external_agent_connections', 'cache', 'cache_locks', 'sessions'], true)) {
                    $out[$c.'.'.$row->t] = $db->selectOne("select count(*) || ':' || md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from \"{$row->t}\" x")->h;
                }
            }
        }
        $say($out);
    default:
        fwrite(STDERR, 'Unknown op');
        exit(2);
}
