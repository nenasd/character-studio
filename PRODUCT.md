# Character Studio
<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
게임 설치 파일에서 캐릭터 외형을 찾아 로컬에서 살펴보고 포즈와 모션을 확인하는 사용자.

## Product Purpose
서로 다른 게임·엔진의 원본 참조를 해석해 모델, 부품, 재질을 조립하고 하나의 독립된 Windows 앱에서 확인한다. 부분 조립을 완성 성공으로 표시하지 않는다.

## Operating Context
Electron / vanilla JavaScript / Three.js로 구현된 기존 데스크톱 앱. 한국어 UI, 로컬 게임 폴더와 추출 패키지, 저장 라이브러리를 사용한다.
기본 흐름은 게임 폴더 선택 → 캐릭터·외형 선택 → 명시적 불러오기 → 필요할 때 모션 추가다. 2026-11-03 사용자가 이 흐름과 접을 수 있는 검사·고급 설정을 승인했다.

추가 UI 점검에서는 캐릭터·외형을 찾는 목록을 우선 개선한다. 기존 폴더 → 외형 → 명시적 불러오기 → 선택적 모션 흐름과 접힌 검사·고급 설정을 유지한다. 플로랜스 구성 버튼 시험은 철회됐으며 기존 드롭다운을 사용한다.

## Capabilities and Constraints
- 원본별 독립 구성과 스타일을 유지하고 사용자 선택 전 추출하지 않는다.
- 추출·조립·6GiB 자원 관리 정책, 저장된 경로·키·라이브러리를 디자인 작업으로 바꾸지 않는다.
- 모델 회전·확대, 관절 조작, 모션 재생, 환경·조명·재질 확인을 유지한다.
- 오류와 진행 상황은 찾기 쉬워야 하며 검사 상세는 필요할 때 열 수 있어야 한다.
- 긴 내부 파일명, 많은 모션과 부품 목록, 창 크기 변경, 키보드 사용을 처리한다.

## Product Principles
- 모델이 중심이며 부가 설명이 작업 공간을 압도하지 않는다.
- 빈 상태는 다음 행동을 안내하고 실패는 원인과 회복 경로를 보여준다.
- 게임별 이름 규칙을 보편적인 사실로 표현하지 않는다.
- 일반 작업과 고급 진단은 구분하되 모든 기존 기능에 접근할 수 있게 한다.

## Evidence on Hand
src/, AI_GUIDE.md, HARNESS.md, ASSEMBLY_GUIDELINES.md, reports/ui-redesign/before-empty.png, reports/ui-redesign/before-model.png. 실제 게임과 동일한 화면 품질을 보장한다는 주장은 없다.
