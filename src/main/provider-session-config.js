'use strict';

/**
 * ACP session config helpers (model + thought/reasoning level).
 * Options come from the Provider (`session/new|resume` → `configOptions`); Desktop never hardcodes a model list.
 */

const MODEL_CATS = new Set(['model']);
const THOUGHT_CATS = new Set(['thought_level']);
const MODEL_IDS = /^(model|models)$/i;
const THOUGHT_IDS = /^(thought[_-]?level|reasoning[_-]?effort|reasoning|effort|thinking)$/i;

function asArray(v) {
  return Array.isArray(v) ? v : [];
}

/** Flattens select values; ACP may return a flat list or grouped options. */
function flattenSelectOptions(options) {
  const out = [];
  for (const item of asArray(options)) {
    if (!item || typeof item !== 'object') continue;
    if (Array.isArray(item.options)) {
      for (const nested of item.options) {
        if (nested && typeof nested.value === 'string') {
          out.push({
            value: nested.value,
            name: String(nested.name || nested.value),
            description: nested.description || null,
            group: item.name || item.group || null,
          });
        }
      }
      continue;
    }
    if (typeof item.value === 'string') {
      out.push({
        value: item.value,
        name: String(item.name || item.value),
        description: item.description || null,
        group: null,
      });
    }
  }
  return out;
}

function normalizeOption(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.configId || '').trim();
  if (!id) return null;
  const type = raw.type === 'boolean' ? 'boolean' : 'select';
  const category = typeof raw.category === 'string' ? raw.category : null;
  const base = {
    id,
    name: String(raw.name || id),
    description: raw.description || null,
    category,
    type,
  };
  if (type === 'boolean') {
    return { ...base, currentValue: raw.currentValue === true, options: [] };
  }
  return {
    ...base,
    currentValue: raw.currentValue == null ? null : String(raw.currentValue),
    options: flattenSelectOptions(raw.options),
  };
}

function normalizeConfigOptions(configOptions) {
  return asArray(configOptions).map(normalizeOption).filter(Boolean);
}

function findOption(options, { categories, idPattern }) {
  const list = asArray(options);
  const byCat = list.find((o) => o.type === 'select' && o.category && categories.has(o.category));
  if (byCat) return byCat;
  return list.find((o) => o.type === 'select' && idPattern.test(o.id)) || null;
}

/** Prefer category `model` / `thought_level`; fall back to known option ids (Codex reasoning_effort, etc.). */
function pickModelThought(configOptions) {
  const options = normalizeConfigOptions(configOptions);
  const model = findOption(options, { categories: MODEL_CATS, idPattern: MODEL_IDS });
  const thought = findOption(options, { categories: THOUGHT_CATS, idPattern: THOUGHT_IDS });
  return { options, model, thought };
}

function currentSelection(option) {
  if (!option) return null;
  if (option.type === 'boolean') return { value: option.currentValue === true, name: option.currentValue ? 'on' : 'off' };
  const value = option.currentValue == null ? null : String(option.currentValue);
  if (value == null) return null;
  const hit = option.options.find((o) => o.value === value);
  return { value, name: hit ? hit.name : value };
}

/**
 * Classifies a discovered model option as free / paid / unknown from ACP metadata only
 * (value, display name, description). Never invents a catalog.
 *
 * OpenCode free models are typically `opencode/…-free` or named "Free" / Big Pickle with $0 input.
 */
function classifyModelTier({ value, name, description } = {}) {
  const v = String(value || '');
  const label = String(name || '');
  const desc = String(description || '');
  const blob = `${v} ${label} ${desc}`.toLowerCase();

  if (!v) return 'unknown';

  const freeHint =
    /(^|[\s/_-])free([\s/_-]|$)/i.test(v)
    || /\bfree\b/i.test(label)
    || /\bfree\b/i.test(desc)
    || /big-pickle/i.test(v)
    || /cost\s*[:=]\s*0(?:\.0+)?\b/i.test(blob)
    || /\$0(?:\.0+)?\b/.test(blob)
    || /no\s+input\s+price|input\s+price\s*[:=]\s*0/i.test(blob);

  const paidHint =
    /\bpaid\b/i.test(blob)
    || /\$[1-9]\d*(?:\.\d+)?/.test(blob)
    || /per\s*m(?:illion|tok)/i.test(blob)
    || /\bopencode-go\b/i.test(v);

  if (freeHint && !paidHint) return 'free';
  if (paidHint && !freeHint) return 'paid';
  // OpenCode / OpenCode Go provider ids without free markers → treat as paid/unknown (never auto-select).
  if (/^(anthropic|openai|google|google-vertex|openrouter|groq|mistral|xai|deepseek)\//i.test(v)) return 'paid';
  if (/^opencode\//i.test(v) && freeHint) return 'free';
  if (/^opencode\//i.test(v) && !freeHint) return 'unknown';
  return 'unknown';
}

function annotateModelValues(values) {
  return asArray(values).map((item) => {
    const tier = classifyModelTier(item);
    return {
      ...item,
      tier,
      free: tier === 'free',
    };
  });
}

function catalogView(configOptions, { freeOnly = false } = {}) {
  const { options, model, thought } = pickModelThought(configOptions);
  let modelValues = model ? annotateModelValues(model.options) : [];
  if (freeOnly && model) {
    modelValues = modelValues.filter((v) => v.tier === 'free');
  }
  const current = model ? currentSelection(model) : null;
  const currentAllowed = !freeOnly || !current || modelValues.some((v) => v.value === current.value);
  return {
    available: options.length > 0,
    freeOnly: !!freeOnly,
    model: model ? {
      id: model.id,
      name: model.name,
      current: currentAllowed ? current : null,
      values: modelValues,
    } : null,
    thoughtLevel: thought ? {
      id: thought.id,
      name: thought.name,
      current: currentSelection(thought),
      values: thought.options,
    } : null,
    raw: options.map((o) => ({
      id: o.id, name: o.name, category: o.category, type: o.type,
      currentValue: o.currentValue,
      values: o.type === 'select'
        ? (o.id === (model && model.id) ? modelValues : annotateModelValues(o.options))
          .map((v) => ({ value: v.value, name: v.name, tier: v.tier, free: !!v.free }))
        : [],
    })),
  };
}

/**
 * Builds ordered set_config_option steps from Owner prefs.
 * Model first, then thought level (model change can rewrite allowed efforts).
 * Empty prefs → no steps (Provider default stays).
 */
function planConfigApply(configOptions, prefs = {}) {
  const { model, thought } = pickModelThought(configOptions);
  const steps = [];
  const wantModel = prefs && typeof prefs.model === 'string' ? prefs.model.trim() : '';
  const wantThought = prefs && typeof prefs.thoughtLevel === 'string' ? prefs.thoughtLevel.trim() : '';
  const freeOnly = !!(prefs && prefs.freeOnly);

  if (model && wantModel) {
    const hit = model.options.find((o) => o.value === wantModel);
    const allowed = hit && (!freeOnly || classifyModelTier(hit) === 'free');
    if (allowed && model.currentValue !== wantModel) {
      steps.push({ configId: model.id, value: wantModel, kind: 'model' });
    }
  }
  if (thought && wantThought && thought.options.some((o) => o.value === wantThought) && thought.currentValue !== wantThought) {
    steps.push({ configId: thought.id, value: wantThought, kind: 'thoughtLevel' });
  }
  return steps;
}

function sanitizeProviderPrefs(input) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [id, v] of Object.entries(input)) {
    if (!/^[a-z0-9-]{1,64}$/.test(id) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const model = typeof v.model === 'string' ? v.model.trim().slice(0, 128) : '';
    const thoughtLevel = typeof v.thoughtLevel === 'string' ? v.thoughtLevel.trim().slice(0, 64) : '';
    const entry = {
      model: model || null,
      thoughtLevel: thoughtLevel || null,
    };
    if (Object.prototype.hasOwnProperty.call(v, 'freeOnly')) {
      entry.freeOnly = v.freeOnly !== false;
    }
    out[id] = entry;
  }
  return out;
}

function pinFromCatalog(catalog) {
  return {
    model: catalog && catalog.model && catalog.model.current ? catalog.model.current.value : null,
    modelName: catalog && catalog.model && catalog.model.current ? catalog.model.current.name : null,
    thoughtLevel: catalog && catalog.thoughtLevel && catalog.thoughtLevel.current ? catalog.thoughtLevel.current.value : null,
    thoughtLevelName: catalog && catalog.thoughtLevel && catalog.thoughtLevel.current ? catalog.thoughtLevel.current.name : null,
  };
}

module.exports = {
  normalizeConfigOptions,
  flattenSelectOptions,
  pickModelThought,
  catalogView,
  planConfigApply,
  sanitizeProviderPrefs,
  pinFromCatalog,
  currentSelection,
  classifyModelTier,
  annotateModelValues,
};
