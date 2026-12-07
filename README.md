# EM CLASS 웹

하남교회 영어예배(EM) 반모임 관리 앱 **EM CLASS** 의 웹 버전입니다 (아이폰 등).

- 이 저장소에는 **화면 코드만** 있습니다. 학생 명단·출석·점수는 여기에 없고,
  각 선생님이 설정에 넣은 GitHub 토큰으로 비공개 저장소에서 읽고 씁니다.
- 반모임 기록: 비공개 `EM-CLASS-data` 저장소의 `shared/class-data.json` (안드로이드 앱과 함께 씀)
- 성인 명단: 비공개 `EM-CLASS-data` 저장소의 `shared/adults.json` (안드로이드 앱과 함께 씀)
- 학생 명단: 비공개 `EM-roster` 저장소의 `roster.json` (bestWorshiper 앱과 함께 씀)

## 아이폰에 설치
1. Safari 로 https://hanamchurch.github.io/em-class-web/ 를 엽니다.
2. 공유 버튼 → **홈 화면에 추가**.
3. 앱을 열고 오른쪽 위 ☰ 버튼에서 관리자에게 받은 토큰을 넣습니다.

소스는 비공개 `EM-CLASS` 저장소의 `web/` 폴더에서 관리하고 `tools/deploy_web.sh` 로 이 저장소에 올립니다.
