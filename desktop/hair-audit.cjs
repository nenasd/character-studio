const { roleOf } = require('./character-discovery.cjs');
function auditHair({ entry = {}, components = [], parts = [], choice = 'unknown', sourceIdentity = null }) {
  const role = roleOf(entry.name, entry.source), required = !['hair', 'weapon', 'auxiliary','face','head'].includes(role) && (entry.type === 'Animator' || entry.kind === 'SkeletalMesh' || entry.hasAnimation || entry.type === 'SkeletalMesh');
  const named = components.filter(c => roleOf((c.name ?? '') + '_' + (c.meshName ?? ''), c.path ?? '') === 'hair');
  const expected = named.filter(c => c.included === true || c.active !== false);
  const missing = expected.filter(c => c.referencePresent && !c.resolved);
  const included = expected.filter(c => c.resolved && c.included !== false);
  const selected = parts.filter(p => roleOf(p.name ?? p.source?.split('/').pop() ?? '', p.source) === 'hair');
  let status = 'unresolved', evidence = 'none', message = '머리카락이 몸체에 포함됐는지 또는 별도 부품인지 확인이 필요합니다.';
  if (!required) { status = 'not-required-for-part'; message = '개별 부품·일반 모델입니다. 캐릭터 전체의 헤어 구성 검사는 적용하지 않습니다.'; }
  else if (missing.length && !selected.length) { status = 'missing-source-reference'; evidence = 'source-reference'; message = '원본에서 참조한 머리카락 메시를 읽지 못했습니다.'; }
  else if (included.length) { status = 'source-referenced'; evidence = 'source-reference-and-component-role'; message = `원본 계층의 머리카락 후보 ${included.length}개가 연결됐습니다. 외형 일치 여부는 별도 확인 대상입니다.`; }
  else if (selected.length) { status = 'selected-shared-part'; evidence = 'explicit-selection'; message = '선택한 공용 헤어 부품을 연결했습니다. 원본 헤어스타일 선택은 미검증입니다.'; }
  else if (choice === 'embedded') { status = 'user-confirmed-embedded'; evidence = 'user-confirmation'; message = '몸체·머리 메시 안에 머리카락이 포함되어 있다고 사용자가 확인했습니다.'; }
  else if (choice === 'none') { status = 'user-confirmed-absent'; evidence = 'user-confirmation'; message = '원래 머리카락이 없는 외형이라고 사용자가 확인했습니다.'; }
  return { schemaVersion: 1, required, status, evidence, message, sourceIdentity, originalStyleVerified: false, expected: named, selected: selected.map(p => ({ source: p.source, attachment: p.attachment })), weaponsRequired: false };
}
module.exports = { auditHair };
