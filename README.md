# 소복 · 갤럭시 비공개 테스트

빅스비 캡슐이 한국어 명령을 받아 PostgreSQL에 분유량과 낮잠 시작·종료를 저장합니다. 갤럭시 앱에서 같은 일지의 날짜별 합계와 기록을 확인하고, 직접 추가·수정·삭제할 수 있습니다. 안드로이드 앱은 마이크 권한을 요청하지 않습니다.

## 1. 개인용 서버 실행

Node.js 22 이상과 PostgreSQL을 준비합니다. PostgreSQL에 소복 전용 데이터베이스를 하나 만들고, 빅스비 클라우드와 갤럭시에서 접속할 수 있는 **인증서가 유효한 HTTPS 주소** 뒤에 서버를 배치합니다. 앱과 캡슐에 넣는 주소는 경로가 없는 주소입니다. 예를 들어 `https://journal.example.com`입니다. `localhost`와 로그인 화면을 띄우는 개인용 미리보기 URL은 빅스비 서버가 호출할 수 없습니다.

```bash
cd server
npm ci
export DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/sobok'
export VOICE_API_KEY="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
npm start
```

운영 호스트에서는 두 환경변수를 비밀 설정에 저장하고, 재시작할 때 같은 값을 사용합니다. 서버는 기본 3000번 포트에서 대기하며 `GET /health`로 데이터베이스 연결을 확인할 수 있습니다. 컨테이너를 쓰는 호스트는 `server/Dockerfile`을 사용하고 동일한 환경변수를 전달합니다. 데이터는 PostgreSQL에 저장되므로 호스트를 재시작해도 남습니다.

### Render와 Neon으로 무료 테스트

Neon 무료 프로젝트를 만들고, [Render Blueprint로 소복 배포](https://render.com/deploy?repo=https://github.com/layland/Sobok)를 열어 Neon의 PostgreSQL 연결 문자열을 Render의 `DATABASE_URL`에 입력합니다. 저장소의 `render.yaml`이 무료 웹 서비스를 선택하고 빅스비 인증 키를 생성합니다. Render의 HTTPS 주소에서 `/health`가 `{"ok":true}`를 반환하면 앱을 연결할 수 있습니다.

Render 무료 웹 서비스는 요청이 없으면 잠듭니다. 한동안 사용하지 않은 뒤 첫 빅스비 요청이 실패하면 Render 서비스가 다시 시작된 후 일지를 확인하고 다시 말해 주세요.

## 2. 갤럭시 앱 연결

1. 디버그 APK를 갤럭시에 설치합니다. 직접 빌드할 때는 JDK 17 이상과 Android SDK 35를 준비하고 `android`에서 `./gradlew assembleDebug`를 실행합니다.
2. 서버와 같은 `DATABASE_URL`이 설정된 터미널에서 `cd server && npm run pair`를 실행합니다. 컨테이너에 배포했다면 그 컨테이너 안에서 `node pair.mjs`를 실행합니다.
3. 소복 앱에 HTTPS 주소와 나온 코드를 입력합니다. 코드는 15분 동안 한 번만 쓸 수 있습니다. 갤럭시 앱의 연결 해제로 해당 기기의 접근을 취소할 수 있습니다.

## 3. 한국어 빅스비 캡슐 연결

1. 삼성 계정으로 [Bixby Developer Center](https://bixbydevelopers.com/)에 로그인합니다. Developer Console에서 팀과 캡슐을 등록한 뒤 `capsule/capsule.bxb`의 `playground.sobok`을 등록된 캡슐 ID로 바꿉니다. 프로젝트를 처음 열기 전에 `python3 capsule/prepare-training.py`를 실행해 학습 항목의 ID를 맞춥니다.
2. Console의 **Configuration & Secrets → Development**에서 Configuration에 `journal.url`로 HTTPS 주소를, Secrets에 `journal.voiceKey`로 서버와 동일한 `VOICE_API_KEY`를 등록합니다. 키를 APK나 캡슐 소스에 넣지 않습니다.
3. Bixby Developer Studio에서 `capsule` 폴더를 열고 `bixby-mobile-ko-KR` 학습 모델을 컴파일합니다. Training에서 숫자가 `FeedAmount`로 인식되는지와 분유량이 빠진 문장의 후속 질문을 확인합니다. Studio에서 학습 항목을 수정한 뒤에는 수정 사항을 유지하도록 생성 스크립트를 다시 실행하지 않습니다.
4. 삼성의 [실기기 테스트 안내](https://bixbydevelopers.com/dev/docs/dev-guide/developers/testing.on-device)에 따라 갤럭시에서 개발자 옵션을 활성화하고, 비공개 제출의 QR 코드 또는 revision 번호를 적용합니다.

### 실기기에서 확인할 문장

- “하이 빅스비, 소복에서 분유 100밀리 기록해 줘”
- “하이 빅스비, 소복에서 지금 낮잠 시작 기록해 줘”
- “하이 빅스비, 소복에서 방금 낮잠에서 깼다고 기록해 줘”
- “하이 빅스비, 소복에서 분유 먹인 거 기록해 줘” 다음 “100밀리리터”

앱을 닫고 잠금 해제 상태, 잠금화면, 화면을 끈 상태에서 확인합니다. 빅스비 응답과 앱의 실제 저장 행을 함께 확인합니다. 서비스 이름을 빼고 “분유 100밀리 먹였어”도 비교합니다. 잠금 해제 요청이 나오면 갤럭시 모델, One UI 버전, 빅스비 버전과 동작을 기록합니다.

## 검증과 배포 범위

`server`에서 `npm test`를 실행하면 실제 임시 PostgreSQL에 연결해 수유·낮잠, 중복 요청, 일회용 코드, 날짜 합계, 수동 수정·삭제, 연결 장애를 검사합니다. 캡슐의 자바스크립트와 API 요청 형식도 검사합니다. 삼성 계정에서의 자연어 모델 컴파일과 잠긴 갤럭시에서의 음성 동작은 실기기 테스트 단계에 해당합니다.

한 데이터베이스가 한 아기의 일지입니다. 접근 권한은 연결 코드를 받은 기기와 비공개 캡슐에 부여됩니다. 여러 가정에 공개할 때는 사용자별 계정 연결과 데이터 분리, 삼성 마켓플레이스 심사가 필요합니다.

## GitHub 테스트 릴리즈

`main`에 푸시하면 GitHub Actions가 테스트와 Android 컴파일을 확인합니다. 설치용 APK를 배포하려면 기존 소복 디버그 서명 키가 있는 빌드 환경에서 `./scripts/release-apk.sh`를 실행합니다. 이 명령은 원격 `main`과 일치하는 소스를 빌드한 후, 동일한 인증서로 서명된 APK와 SHA-256 체크섬을 별도 릴리즈 브랜치에 올립니다. GitHub Actions가 그 파일을 검증하고 시험판을 게시합니다.

APK 서명에 사용하는 디버그 키는 빌드 환경에 보관합니다. 저장소의 `android/release-certificate.sha256`는 원래 소복 APK에서 추출한 공개 인증서 지문입니다. 처음 제공된 APK의 서명과 일치하는 배포본은 기존 앱 위에 업데이트할 수 있습니다. GitHub에서 별도 키로 서명됐던 초기 `build-2.1` APK를 설치한 경우에는 새 배포본으로 한 번 교체 설치해야 합니다.
