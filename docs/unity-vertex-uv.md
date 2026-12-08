# Unity 정점 UV 재매핑과 기본색 텍스처

2026-11-11. 실측 표본: SAMURAI MAIDEN `pre_cstm_31_sayo_00`(항목 `b9ce7422…`), 셰이더 `JKS/JKS_character_cstm`.

## 문제
의상 albedo 한 장(4096²)에 왼쪽 절반은 깨끗한 의상, 오른쪽 절반은 오염·찢김 의상이 함께 들어 있다. 정점 셰이더가 메시 UV를 두 절반으로 나눠 넘긴다.

```
o6 = (uv.x*0.5, uv.y, uv.x*0.5+0.5, uv.y)
```

뷰어는 `_MainTex`를 메시 UV(0~1) 그대로 붙였다. 그래서 오른쪽(오염) 절반이 가로로 두 배 늘어나 옷 일부에 붙었다.

## 원인 두 가지
1. **바인딩 누락**: 이 Unity 버전은 하위 프로그램의 `m_Parameters`가 비어 있다. 상수 버퍼 배치는 패스 단계의 `m_CommonParameters`에 있다. 텍스처 슬롯과 일부 상수 버퍼 슬롯은 프로그램 블롭에서 DXBC 코드 뒤쪽에만 있다. 디코더는 빈 `m_Parameters`를 그대로 썼기 때문에 컴파일 해석이 텍스처 이름을 몰랐다.
2. **정점 변환 미반영**: 픽셀 해석기는 TEXCOORD0 xyzw 입력만 메시 UV로 인식했다. 정점 셰이더가 만든 상수 비율·위치 사본(TEXCOORD4)은 알지 못했다.

## 변경
- `tools/unity_shader_snapshot.py`(증거 v4)와 `tools/unity_vertex_snapshot.py`(v3)에 `program_parameters`를 추가했다.
  - 직렬화된 하위 프로그램 값이 있으면 그대로 쓴다.
  - 리소스나 상수 버퍼를 선언했는데 목록이 모두 비어 있으면 공용 파라미터를 쓴다.
  - 블롭 뒤쪽 항목은 다음 형식일 때만 받아들인다.
    - 텍스처: `[이름][?][tN][sM][D3D 차원 4=Texture2D]`
    - 버퍼 바인딩: `[이름][1][CBn]`
  - 각 항목이 서로 다른 DXBC 선언 슬롯(`dcl_resource_texture2d`·`dcl_sampler`·`dcl_constantbuffer`)과 맞아야 한다.
  - 그림자 맵 같은 전역 슬롯에는 이름을 붙이지 않는다.
  - 아무것도 보충하지 않은 프로그램은 원래 값을 바이트 그대로 돌려준다.
- `tools/unity-shader-inputs.mjs`
  - 텍스처 파라미터의 `m_Name`을 인식한다.
  - 선택 옵션 `unormParameters`가 주어지면 UNORM 텍스처 샘플이 0~1 범위라는 사실로 부호를 증명하고 `saturate(x≤0)=0`을 접는다.
  - 증거 스키마 4를 받는다.
- `tools/unity-vertex-uv.mjs` `compiledBaseUvTransform`
  1. 앞면 컬링이 아닌 비보조 표면 패스를 모두 고른다.
  2. 그 패스의 모든 정점 프로그램이 같은 상수 아핀 TEXCOORD0 사본을 쓸 때만 그 사본으로 픽셀 입력을 채운다.
  3. 재질 직렬 값과 UNORM 부호 증명을 넣고 픽셀 프로그램을 해석한다.
  4. 출력이나 discard에 실제로 도달하는 기본색 샘플만 남긴다. 분기와 반복 출구는 합쳐서 본다. 반복문 안의 기본색 샘플은 미확인으로 처리한다.
  5. 모든 프로그램이 같은 변환 하나를 낼 때만 `verified`다.
  6. 항등이 아닌 변환이 없으면 `not-applicable`로 끝낸다.
- `tools/unity-materials.mjs`: TexEnv 크기·위치가 항등이고 증명이 `verified`일 때만 기본색 텍스처에 변환을 적용한다. 감사 기록에 `applied.compiledBaseUv`를 남긴다.
- 캐시 키: 일반 Unity 추출 서명에 디코더 2종, `enrich-unity-shaders.py`, `unity-vertex-uv.mjs`를 추가했다. ZZZ 서명에는 `unity-vertex-uv.mjs`를 추가했다.

## 오염·찢김 상태 옵션(2026-11-11 구현)
- **증명**: `tools/unity-vertex-uv.mjs`의 `compiledBlendState`가 맡는다.
  - 기본색 UV가 검증된 재질에서, 프로그램이 쓰는 직렬 스칼라 재질 값을 하나씩 기호로 둔 채 픽셀 프로그램을 해석한다.
  - 두 기본색 샘플과 그 기호가 처음 함께 들어가는 쓰기를 혼합 지점으로 잡는다.
  - 그 식이 `lerp(깨끗함, 대체, clamp((P - mask.ch) * k, 0, 1))`과 무작위 256회 입력에서 1e-6 이내로 같아야 한다. 이때 맞는 채널과 증폭값이 정확히 하나여야 한다.
  - 혼합 계약은 모든 표면 프로그램에서 같아야 한다. discard 기준값(`혼합 알파 - c < 0`)은 패스별로 같아야 한다.
- **sayo 결과**: `_DirtPower`, `_DirtTex.r`, k=6.25, 대체 UV offset [0.5,0]. 기준값은 패스 0/0이 0.99(LEqual, 불투명 본체), 0/1이 0.1(Less, 가장자리)이다. 144개 프로그램이 같았다.
- **재질**: `extras.studioStateBlend`(마스크 텍스처 번호, 채널, 증폭값, 대체·마스크 UV, 범위 [0, 1+1/k], 원본 값)를 기록한다.
  - 기준값이 있으면 `alphaMode MASK`에 가장 낮은 패스 기준값(0.1)을 쓴다.
  - 근사: 0.1~0.99 가장자리를 원본은 알파 블렌드로 그리지만 뷰어는 불투명하게 그린다.
  - `studioUnityConversion.opacityApplied`를 함께 표시해 FBX 원래 알파가 덮어쓰지 않게 했다.
- **뷰어**: `src/core/source-state-blend.js`
  - 원본 값에서는 패치하지 않는다.
  - 다른 값에서는 `map_fragment`만 같은 텍스처의 대체 영역과 마스크로 섞도록 바꾸고, 원본 값으로 돌아오면 원래 훅으로 복원한다.
  - 마스크는 패키지 파일 URL이 살아 있는 불러오기 중에 받는다. 실패하면 해당 재질에만 옵션을 붙이지 않고 부가 기능 건너뜀으로 표시한다.
  - UI는 "MATERIAL / 원본 재질 입력" 영역의 재질별 슬라이더와 "원본 값으로" 버튼이다.
- **확인**: 실제 뷰어에서 0 → 0.5 → 0.8 → 1.16으로 올리자 얼룩·망토 끝 찢김·스타킹 구멍이 dirt 순서대로 늘었다(`.cache/import-validation/sayo-state-20261111/states.png`).
- **한계**
  - 같은 재질에서 매트캡 미리보기와 동시에 켜면 나중에 켠 쪽 패치만 남는다. 현재 대상 재질에는 매트캡이 없다.
  - 그림자 깊이 패스에는 찢김을 반영하지 않는다.
  - `_MultTex`(셰이딩 마스크)의 같은 혼합은 뷰어가 그 텍스처를 쓰지 않아 대상이 아니다.

## 오염·찢김 해석 근거
- **오염**: `w = saturate((_DirtPower - _DirtTex.r) * 6.25)`이다. 기본색은 `lerp(main(깨끗한 UV), main(오염 UV), w)`이고, `_MultTex`도 같은 방식으로 섞는다. `_DirtPower`는 원본 0이라 w=0, 즉 깨끗한 절반이다.
- **찢김**: 섞인 알파에 대해 `discard if a - 0.99 - v12.x < 0`이다. 오염된 절반의 알파 구멍이 찢김이다. 그래서 오염 정도 하나로 dirt R값이 정한 순서대로 오염→찢김이 진행된다.
- **부품 숨김(v12.x)**: 정점 셰이더가 `uv.y≥1`이면 `cb3[2].x`, `uv.y≤0`이면 `cb3[2].y`를 넣는다. 상수 버퍼 배치상 각각 `_PartsHide1`·`_PartsHide2`이고 원본 값은 0이다. 찢김과는 다르다.
- **제안**: 기본값은 원본 값(깨끗함)으로 둔다. 뷰어에 "오염 정도" 재질 상태 옵션을 두고, 같은 메시·텍스처에서 셰이더 상수만 바꾼다. 파츠 전환과는 다르다. 위 절에서 구현했다.

## 검증(2026-11-11)
- **SAMURAI**: `mat_cstm`은 두 ForwardLit 패스(0/0, 0/1)의 144개 프로그램이 `scale [0.5,1] offset [0,0]`으로 일치했다. 나머지 5개 재질은 `not-applicable`이었다. 실제 GameImports 재추출(작업 `b163a0a8…`) 뷰어 화면에서 얼룩과 찢긴 무늬가 사라졌다(`.cache/import-validation/sayo-render-20261111/compare-torso.png`).
- **GF2**: 7개 추출본(캐릭터 5명)에서 새 디코더 증거가 기존과 같았다(schemaVersion 제외). 같은 폴더에서 기존·신규 재질 코드를 돌린 glTF·감사 기록이 바이트 단위로 같았다.
- **ZZZ**: 3개 추출본에서 재질 코드 결과가 같았다. 기존 증거에 보충 조건(텍스처 선언 후 바인딩 없음, 상수 버퍼 슬롯 미바인딩)은 0건이었다. ZZZ 재추출은 하지 않았다.
- **테스트**: `tests/unity-vertex-uv.test.mjs` 5개, `tests/test_unity_shader.py` 6개, 관련 JS 69개가 통과했다.

## 한계
- 툰 조명(ramp·matcap·mult)은 재현하지 않는다. 화면 색은 원본 게임과 다를 수 있다.
- 재질 키워드가 확인되지 않은 셰이더의 다른 컴파일 입력(PBR·노멀 등)은 여전히 막혀 있다(`source-material-keywords-unverified`).
