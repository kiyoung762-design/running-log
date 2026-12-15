# 오늘도 심장 ON (running-log)

달리는 동안 지도에 현재 위치와 지나온 경로가 실시간으로 그려지고, 1km마다 거리·시간·평균 페이스를 음성으로 알려 주는 달리기 기록 앱입니다.

- 앱: https://kiyoung762-design.github.io/running-log/
- 정적 PWA (HTML/CSS/JS, 서버 없음) — 기록은 기기 안(localStorage)에만 저장됩니다.

## 기능

- **달리기**: 시작하면 지도 위에 현재 위치(지도가 따라감)와 경로가 실시간으로 그려집니다. 거리·시간·평균 페이스·현재 페이스·칼로리. 일시정지·재개·종료(요약 확인 후 저장).
- **목표**: 3·5·10km 또는 직접 입력, 자유 달리기. 목표의 절반과 100%에서 음성 안내, 화면에 진행률 바.
- **음성 안내**: 1km마다 거리·시간·평균 페이스, 목표 절반·완주 안내. 기기에 있는 한국어 목소리 중 차분한 여성 목소리를 우선 고릅니다(rate 0.92~0.94). 음성·진동 켜고 끄기.
- **음악**: 달리는 동안 유튜브 플레이리스트(러닝용 4종)나 직접 붙여넣은 유튜브 링크로 음악을 재생합니다. 안내 음성이 나오면 볼륨을 잠시 낮추고, 재생 오류가 나면 다음 곡으로 넘어갑니다.
- **몸 기록**: 시작할 때 키·몸무게(그리고 인바디 결과지가 있으면 골격근량·체지방률)를 넣습니다. 설정에서 언제든 고칠 수 있고, 측정 이력은 체중·체지방률 라인 그래프로 보여 줍니다.
- **칼로리**: 몸무게 × 거리(km) × 1.036 으로 계산한 **추정치**입니다. 의료용 측정값이 아닙니다.
- **기록·통계**: 날짜·거리·시간·페이스·칼로리 목록, 탭하면 경로 지도와 1km 구간, 당시 체중·BMI·체지방. 이번 주·이번 달 누적, 최장 거리, 최고 평균 페이스.
- **결과지**: 종료하면 1080×1350 결과지 이미지를 만들어 공유 시트(갤러리 저장)나 다운로드로 남길 수 있습니다. 연한 황토색 바탕에 실제 지도(OpenStreetMap 타일) 위로 달린 경로가 얹히고, 지도 위에 심장 워터마크가 희미하게 깔립니다. 지도를 못 불러오면 선으로만 그린 경로로 대체됩니다.
- **목적지까지**: 목표 대신 약속 장소를 정해 그곳까지 달릴 수 있습니다. 지도를 눌러 고르거나 이름으로 검색하고, 달리는 동안 남은 직선거리·방향(지도 위 화살표)을 보여 주며, 50m 안에 들어오면 음성·진동으로 도착을 알립니다. 도착하면 완주로 기록됩니다.
- **스트릭·배지**: 며칠 내리 달렸는지(🔥 N일 연속) 보여 주고, 첫 러닝·5km·10km·3일/7일/30일 연속·누적 50km/100km 배지를 모읍니다.
- **오늘 날씨**: 현재 위치 기준 기온·날씨·강수확률·미세먼지(open-meteo, 키 필요 없음)를 한 줄로 보여 줍니다. 앱을 열 때만 갱신되며 푸시 알림은 없습니다.
- **코스**: 지난 기록을 「내 코스」로 저장해 지도에 다시 띄울 수 있고, 광주 실제 장소(풍영정천·상무시민공원·광주천·승촌보·광주호호수생태원)를 추천 목적지로 제공합니다.
- **주간 리포트**: 일주일이 지난 뒤 앱을 처음 열면 지난주 요약 카드(총 거리·횟수·시간·칼로리·요일 막대·지난주 대비)를 만들어 이미지로 저장할 수 있습니다. 뛴 기록이 없는 주에는 뜨지 않습니다.
- **전국 랭킹**: 이번 주(월~일, 한국 시간) 누적 거리로 전국 러너와 순위를 겨룹니다. 닉네임을 정하고 참여를 켜면 **닉네임과 이번 주 거리만** 익명으로 올라가고(위치·경로·기록은 올리지 않습니다), 상위 50명과 내 순위·상위 %를 보여 줍니다. 참여를 끄면 올린 기록을 바로 지웁니다. 아직 아무도 없으면 「아직 첫 번째 러너예요!」로 안내합니다.
- **앱으로 설치**: 홈 화면에 추가하면 전체 화면 앱으로 열립니다.

## 한계

- 위치 추적은 브라우저 Geolocation 기반입니다. 화면이 떠 있는 동안에는 Wake Lock으로 화면 꺼짐을 막지만, 화면을 끄거나 다른 앱으로 오래 전환하면 위치 기록이 끊길 수 있습니다. 앱이 닫혀도 기록은 자동 저장되어 다음에 열 때 이어서 달릴 수 있습니다.
- 지도는 카카오맵 JavaScript SDK를 씁니다. 네트워크가 없으면 지도는 뜨지 않지만 거리 기록은 계속됩니다.
- 결과지의 지도 배경은 OpenStreetMap 타일(© OpenStreetMap contributors)을 받아 캔버스에 합성합니다. 카카오 정적 지도는 CORS 헤더가 없어 캔버스 저장이 막혀 쓸 수 없었습니다. 타일을 못 받으면 선으로만 그린 경로로 대체됩니다.
- 날씨·주간 리포트·스트릭은 앱을 열 때 계산합니다. 웹앱이라 아침 푸시 알림은 보낼 수 없습니다(추후 과제).
- 전국 랭킹은 Firebase Firestore(프로젝트 giyeong-apps, 급똥·고기없소·서식왕과 같은 프로젝트)를 씁니다. 앱은 랭킹 화면을 처음 열 때만 Firebase를 내려받고, 익명 로그인으로 참가자를 구분합니다. 같은 기기에서는 익명 uid가 유지되지만, 기기를 바꾸거나 앱 데이터를 지우면 새 참가자로 올라가고 그 주의 지난 항목은 남습니다.
- 랭킹 거리는 앱이 계산한 이번 주 누적 거리를 그대로 올립니다. 앱을 고쳐 값을 올리는 조작까지는 막지 못하고, 규칙에 두는 상한(2,000km)만 걸러 냅니다. 순위는 참고용으로 봐 주세요.
- Firestore 보안 규칙에는 아래 블록을 `runlog_board` 용으로 넣어 두었습니다(다른 앱 규칙은 그대로).
  ```
  match /runlog_board/{doc} {
    function validBody() {
      return request.resource.data.keys().hasOnly(['nick', 'meters', 'week', 'uid', 'at'])
      && request.resource.data.nick is string
      && request.resource.data.nick.size() >= 1
      && request.resource.data.nick.size() <= 16
      && request.resource.data.meters is int
      && request.resource.data.meters >= 0
      && request.resource.data.meters < 2000000
      && request.resource.data.week is string
      && request.resource.data.week.size() == 10
      && request.resource.data.at is int;
    }
    allow read: if true;
    allow create: if request.auth != null
    && request.resource.data.uid == request.auth.uid
    && doc == request.resource.data.uid + '_' + request.resource.data.week
    && validBody();
    allow update: if request.auth != null
    && resource.data.uid == request.auth.uid
    && request.resource.data.uid == request.auth.uid
    && request.resource.data.week == resource.data.week
    && request.resource.data.meters >= resource.data.meters
    && validBody();
    allow delete: if request.auth != null && resource.data.uid == request.auth.uid;
  }
  ```
  (문서 ID는 `{uid}_{주 시작일}`, 예: `AbC…_2026-12-14`. 이번 주 거리가 줄면 — 기록을 지웠을 때 — 규칙이 수정을 막으므로 앱이 그 문서를 지우고 다시 올립니다.)
- 음악은 유튜브 임베드라 광고가 재생될 수 있고, 화면이 꺼지면 재생이 멈출 수 있습니다. iOS에서는 임베드 플레이어의 볼륨을 코드로 바꿀 수 없어 자동 볼륨 낮추기가 동작하지 않을 수 있습니다.
