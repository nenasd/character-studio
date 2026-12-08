# Impeccable 개발 도구

이 프로젝트에는 Impeccable4.8.0을 개발 의존성으로 고정 설치했다. Windows engine은0.1.18이며 Codex 프로젝트 스킬과 훅은 공식 설치기로 연결했다.

- 스킬: `.agents/skills/impeccable/SKILL.md`
- Codex 훅: `.codex/hooks.json`
- CLI: `node_modules/.bin/impeccable.cmd`
- 원본: https://github.com/pbakaus/impeccable

## 사용

새 메시지에서 `$impeccable init`으로 제품 문맥을 정리한다. 이후 `$impeccable audit 게임 폴더 가져오기 화면`, `$impeccable critique 왼쪽 모션 목록`, `$impeccable polish 조명 설정 화면`처럼 대상과 작업을 지정한다. 스킬이 표시되지 않으면 프로젝트/코딩 도구를 다시 연다.

터미널 정적 진단:

```powershell
npm run ui:check
npm run ui:check:json
```

진단 종료 코드2는 품질 지적이 발견되었다는 뜻이고1은 실행/대상 읽기 실패다. 설치 확인용 초기 정적 결과는 `reports/impeccable-baseline.json`에 기록했다. 정적 검사만으로 실제 Electron 화면의 접근성·반응형·품질 검증이 완료되는 것은 아니다.

프로젝트의 기존 추출·조립·자원 보호 지침을 함께 적용한다. 디자인 도구의 일반적인 제안만으로 원본 데이터, 추출 정책, 동작, 저장 라이브러리 등을 변경하지 않는다. UI 검토/개선 요청의 범위에 맞춰 사용한다.

공식 프로젝트 설치 갱신:

```powershell
node_modules/.bin/impeccable.cmd install -y --providers=codex --scope=project
```

CLI 버전 갱신은 package.json/package-lock.json과 스킬/엔진의 버전 일치를 함께 확인한다.
