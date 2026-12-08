// Optional external failure analysis panel. Shown under a failed import job that left a
// diagnostic bundle. Nothing is sent until the user reads the exact outbound text and
// confirms. Report text is rendered with textContent only.
const el = (tag, props = {}, children = []) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const CONFIDENCE = { confirmed: '확인됨', likely: '가능성 높음', possible: '가능성 있음' };

export function createFailureAnalysisPanel(desktop) {
  const panel = el('details', { className: 'failure-analysis', hidden: true });
  const status = el('p', { className: 'muted' });
  const body = el('div');
  panel.append(el('summary', { textContent: '외부 AI로 원인 분석 (선택)' }), el('p', { className: 'muted', textContent: '실패 진단 묶음을 외부 분석 서비스로 보내 원인 추정과 수정 방향을 받습니다. 게임 파일 내용과 키 값은 보내지 않고, 경로는 줄여서 보냅니다. 보내기 전에 전송 내용을 그대로 보여 줍니다. 결과는 추정이며 앱에 자동 적용되지 않습니다.' }), status, body);
  let jobId = null;
  const setStatus = (text, error = false) => { status.textContent = text; status.classList.toggle('error', error); };
  const fail = error => setStatus(error?.message ?? String(error), true);

  async function renderSettings() {
    const s = await desktop.failureAnalysisSettings();
    const enabled = el('input', { type: 'checkbox', checked: s.enabled });
    const model = el('input', { type: 'text', value: s.model, placeholder: '모델 이름(필수)', spellcheck: false });
    // Suggestions from the server; the field stays free text for servers without a list.
    const modelChoices = el('select', { hidden: true });
    const loadModels = el('button', { type: 'button', textContent: '모델 목록 불러오기' });
    modelChoices.addEventListener('change', () => { if (modelChoices.value) model.value = modelChoices.value; });
    loadModels.addEventListener('click', async () => {
      loadModels.disabled = true; setStatus('모델 목록을 불러오는 중…');
      try {
        const { models } = await desktop.failureAnalysisModels({ baseUrl: baseUrl.value, ...(key.value ? { apiKey: key.value } : {}) });
        modelChoices.replaceChildren(el('option', { value: '', textContent: models.length ? `목록에서 선택 (${models.length}개)` : '서버가 모델을 0개 알려 줬습니다' }), ...models.map(id => el('option', { value: id, textContent: id })));
        modelChoices.value = models.includes(model.value) ? model.value : ''; modelChoices.hidden = false;
        setStatus(models.length ? '목록에 있어도 키 주인이 허락한 모델인지는 따로 확인하세요.' : '모델 이름을 직접 입력하세요.');
      } catch (error) { fail(error); modelChoices.hidden = true; }
      finally { loadModels.disabled = false; }
    });
    const baseUrl = el('input', { type: 'url', value: s.baseUrl, placeholder: 'https://…/v1', spellcheck: false });
    const key = el('input', { type: 'password', placeholder: s.hasKey ? '저장됨 — 바꾸려면 새 키 입력' : 'API 키(로컬 서버는 비워도 됨)', autocomplete: 'off' });
    const clearKey = el('button', { type: 'button', textContent: '저장된 키 삭제', hidden: !s.hasKey });
    const save = el('button', { type: 'button', textContent: '설정 저장' });
    save.addEventListener('click', async () => {
      try {
        const input = { enabled: enabled.checked, provider: 'openai-compatible', model: model.value, baseUrl: baseUrl.value };
        if (key.value) input.apiKey = key.value;
        await desktop.failureAnalysisSaveSettings(input); key.value = ''; setStatus('설정을 저장했습니다.'); await renderStart();
      } catch (error) { fail(error); }
    });
    clearKey.addEventListener('click', async () => { try { await desktop.failureAnalysisSaveSettings({ apiKey: '' }); setStatus('저장된 키를 삭제했습니다.'); await renderSettings(); } catch (error) { fail(error); } });
    body.replaceChildren(el('fieldset', {}, [el('legend', { textContent: '분석 설정' }),
      el('label', {}, [enabled, ' 외부 분석 사용']), el('p', { className: 'muted', textContent: 'OpenAI 호환 Chat Completions API(GPT, Qwen Cloud, 로컬 서버 등)를 사용합니다.' }),
      el('label', {}, ['API 주소 ', baseUrl]), el('label', {}, ['API 키 ', key]), el('label', {}, ['모델 ', model]),
      el('div', { className: 'buttons' }, [loadModels, modelChoices]),
      el('p', { className: 'muted', textContent: '키는 이 컴퓨터의 OS 암호화로 저장되며 화면으로 다시 표시하지 않습니다.' }),
      el('div', { className: 'buttons' }, [save, clearKey])]));
  }

  async function renderStart() {
    const s = await desktop.failureAnalysisSettings();
    const ready = s.enabled && !!s.baseUrl && !!s.model;
    const previewButton = el('button', { type: 'button', textContent: '전송 내용 확인', disabled: !ready });
    const settingsButton = el('button', { type: 'button', textContent: '분석 설정' });
    previewButton.addEventListener('click', () => renderPreview().catch(fail));
    settingsButton.addEventListener('click', () => renderSettings().catch(fail));
    body.replaceChildren(el('div', { className: 'buttons' }, [previewButton, settingsButton]));
    setStatus(ready ? '' : '외부 분석이 꺼져 있거나 설정이 끝나지 않았습니다. 분석 설정에서 켜세요.');
  }

  async function renderPreview() {
    setStatus('전송할 내용을 준비하는 중…');
    const p = await desktop.failureAnalysisPreview(jobId);
    const send = el('button', { type: 'button', textContent: `${p.destination ?? '분석 서버'}로 전송` });
    const cancel = el('button', { type: 'button', textContent: '취소' });
    cancel.addEventListener('click', () => renderStart().catch(fail));
    send.addEventListener('click', async () => {
      send.disabled = cancel.disabled = true; setStatus('분석 중… 몇 분 걸릴 수 있습니다.');
      try { renderReport(await desktop.failureAnalysisRun(p.previewId)); } catch (error) { fail(error); send.disabled = cancel.disabled = false; }
    });
    body.replaceChildren(
      el('p', { textContent: `받는 곳: ${p.destination ?? '미설정'} · 모델: ${p.settings.model || '미설정'} · ${p.chars.toLocaleString()}자(약 ${p.estimatedTokens.toLocaleString()} 토큰)${p.logLinesTrimmed ? ` · 로그 ${p.logLinesTrimmed}줄 생략` : ''}` }),
      el('pre', { className: 'failure-analysis-outbound', textContent: p.text }),
      el('div', { className: 'buttons' }, [send, cancel]));
    setStatus('아래 내용이 그대로 전송됩니다. 확인 후 전송하세요.');
  }

  function renderReport(record) {
    const r = record.report;
    const list = (title, items, fmt) => items?.length ? [el('h4', { textContent: title }), el('ul', {}, items.map(i => el('li', { textContent: fmt(i) })))] : [];
    body.replaceChildren(
      el('p', { className: 'muted', textContent: `${record.model} · ${record.note}` }),
      el('p', { textContent: r.summary }),
      ...list('원인 추정', r.causes, c => `[${CONFIDENCE[c.confidence] ?? c.confidence}] ${c.hypothesis}${c.evidence?.length ? ' — 근거: ' + c.evidence.join('; ') : ''}`),
      ...list('앱에서 해 볼 것', r.userActions, a => a),
      ...list('개발 수정 방향', r.developerFixes, f => `${f.area}: ${f.direction}`),
      ...list('확인 실험', r.experiments, x => `${x.goal} — 방법: ${x.how} — 기대: ${x.expected}`),
      ...list('부족한 근거', r.missingEvidence, m => m));
    setStatus('분석 결과를 진단 묶음 옆에 저장했습니다.');
  }

  return {
    element: panel,
    show(id) { if (!desktop?.failureAnalysisPreview) return; jobId = id; panel.hidden = false; panel.open = false; setStatus(''); renderStart().catch(fail); },
    hide() { jobId = null; panel.hidden = true; body.replaceChildren(); setStatus(''); },
  };
}
