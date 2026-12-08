// Provider adapter for the optional failure analysis: OpenAI-compatible Chat
// Completions (OpenAI, Qwen Cloud, local servers, ...). Takes the prepared outbound
// text and returns a validated report object. Runs in the main process only; the
// API key never reaches the renderer. The model is always the user's choice.
const { REPORT_SCHEMA, SYSTEM_PROMPT, validateReport } = require('./llm-outbound.cjs');

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

async function analyzeWithOpenAICompatible({ apiKey, model, baseUrl, text, fetchImpl = fetch, timeoutMs = 600000 }) {
  if (!baseUrl) throw fail('LLM_BASE_URL_MISSING', 'API 주소(Base URL)가 설정돼 있지 않습니다.');
  if (!model) throw fail('LLM_MODEL_MISSING', '모델 이름이 설정돼 있지 않습니다.');
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const request = format => ({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: '진단 묶음:\n' + text }], response_format: format });
  const send = async body => {
    try { return await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }); }
    catch { throw fail('LLM_NETWORK', '분석 서버에 연결하지 못했습니다.'); }
  };
  let res = await send(request({ type: 'json_schema', json_schema: { name: 'failure_report', schema: REPORT_SCHEMA, strict: true } }));
  // Some compatible servers accept only plain JSON mode; the schema is then in the prompt.
  if (res.status === 400) res = await send({ ...request({ type: 'json_object' }), messages: [{ role: 'system', content: SYSTEM_PROMPT + '\nReturn one JSON object matching this JSON Schema: ' + JSON.stringify(REPORT_SCHEMA) }, { role: 'user', content: '진단 묶음:\n' + text }] });
  if (res.status === 401 || res.status === 403) throw fail('LLM_AUTH_FAILED', 'API 키가 거부됐습니다.');
  if (res.status === 429) throw fail('LLM_RATE_LIMITED', '요청 한도에 걸렸습니다. 잠시 뒤 다시 시도하세요.');
  if (!res.ok) throw fail('LLM_API_ERROR', `분석 서버 오류(${res.status})`);
  const data = await res.json().catch(() => null);
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length') throw fail('LLM_OUTPUT_TRUNCATED', '분석 결과가 길이 한도에서 잘렸습니다.');
  let report; try { report = JSON.parse(choice?.message?.content ?? ''); } catch { throw fail('ANALYSIS_REPORT_INVALID', '분석 결과를 해석하지 못했습니다.'); }
  return { report: validateReport(report), model: data.model ?? model, usage: { input: data.usage?.prompt_tokens ?? null, output: data.usage?.completion_tokens ?? null } };
}

// GET <baseUrl>/models: the model IDs this key may call. Only IDs are returned;
// a model being listed is not the key owner's permission to use it.
async function listOpenAICompatibleModels({ apiKey, baseUrl, fetchImpl = fetch, timeoutMs = 30000 }) {
  if (!baseUrl) throw fail('LLM_BASE_URL_MISSING', 'API 주소(Base URL)가 설정돼 있지 않습니다.');
  let res;
  try { res = await fetchImpl(baseUrl.replace(/\/+$/, '') + '/models', { method: 'GET', headers: apiKey ? { authorization: 'Bearer ' + apiKey } : {}, signal: AbortSignal.timeout(timeoutMs) }); }
  catch { throw fail('LLM_NETWORK', '분석 서버에 연결하지 못했습니다.'); }
  if (res.status === 401 || res.status === 403) throw fail('LLM_AUTH_FAILED', 'API 키가 거부됐습니다.');
  if (res.status === 404) throw fail('LLM_MODELS_UNSUPPORTED', '이 서버는 모델 목록을 제공하지 않습니다. 모델 이름을 직접 입력하세요.');
  if (!res.ok) throw fail('LLM_API_ERROR', `분석 서버 오류(${res.status})`);
  const data = await res.json().catch(() => null);
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : null;
  if (!rows) throw fail('LLM_MODELS_UNSUPPORTED', '모델 목록 형식을 알 수 없습니다. 모델 이름을 직접 입력하세요.');
  const ids = [...new Set(rows.map(r => typeof r === 'string' ? r : r?.id ?? r?.name).filter(id => typeof id === 'string' && id && id.length <= 200))];
  return ids.sort((a, b) => a.localeCompare(b)).slice(0, 500);
}

const PROVIDERS = { 'openai-compatible': analyzeWithOpenAICompatible };
async function analyze(provider, options) {
  const run = PROVIDERS[provider];
  if (!run) throw fail('LLM_PROVIDER_UNKNOWN', '지원하지 않는 분석 공급자입니다.');
  return run(options);
}

module.exports = { analyze, analyzeWithOpenAICompatible, listOpenAICompatibleModels, PROVIDER_IDS: Object.keys(PROVIDERS) };
