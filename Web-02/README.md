# 마케터 포트폴리오 웹페이지

채용 담당자나 클라이언트가 **30초 안에** "이 사람이 우리 문제를 풀 수 있나"를 판단하도록 만든 성과 중심 포트폴리오입니다.
[PRD.md](PRD.md)(수업에서 쓴 기획서 원본)를 그대로 따랐고, 빌드 없이 순수 HTML·CSS·자바스크립트로 만들었습니다.

> **예시 인물·가상 데이터** — 이 페이지의 인물(윤가온), 회사(패션 이커머스 A사 등), 모든 수치는 수업용으로 지어낸 것입니다. 실존 인물·브랜드와 관계없습니다. 페이지 맨 아래와 이력서에도 같은 안내가 있습니다. 자기 내용으로 바꾸는 법은 [내 포트폴리오로 바꾸기](#내-포트폴리오로-바꾸기)를 보세요.
>
> 인공지능활용실습 — 02. PRD로 마케터 포트폴리오 만들기. 수업에서는 claude.ai 아티팩트로 만들었고, 이 폴더는 그것을 실제로 쓸 수 있는 웹페이지로 다시 만든 것입니다.

## 실행

- **내 컴퓨터에서**: `index.html`을 더블 클릭합니다.
- **온라인**: **[https://wonsang03.github.io/ai-practice-assignments/Web-02/](https://wonsang03.github.io/ai-practice-assignments/Web-02/)**
- **이력서**: 페이지의 "이력서 PDF" 버튼, 또는 `resume.html`(A4 인쇄용. `resume.html?lang=en`은 영문)

글꼴(Pretendard 1.3.9, 한글 서브셋)만 인터넷(jsDelivr)에서 받습니다. 오프라인이면 시스템 글꼴로 보이고 기능은 모두 그대로 동작합니다.

## 화면 구성 — 30초 설계

PRD 4장의 시간 예산대로 위에서 아래로 놓았습니다. 섹션마다 배경색을 달리해 스크롤하면서도 어디쯤인지 알 수 있습니다.

| 시간 | 섹션 (`id`) | 보이는 것 | 색 |
| --- | --- | --- | --- |
| 0–5초 | **Hero** (`hero-introduction`) | 한 줄 포지셔닝, 대표 지표 3개(카운트업), CTA 2개(프로젝트 문의·이력서 PDF), 가능 일정, **케이스별 Before → After 차트** | 남색 |
| 5–10초 | **Proof Bar** (`proof-bar`) | 협업 업종(NDA 표기), 경력 7년 · 담당 프로젝트 47건 · 운영 광고비 38억 원 · 재계약률 | 연회색 |
| | **숫자로 보는 성과** (`performance-metrics`) | 핵심 숫자 3개와 **지난 3년 성과**(연도별 프로젝트 수와 대표 결과) | 크림 |
| 10–25초 | **케이스 스터디** (`case-studies`) | 카드 6개, 필터 4종(퍼포먼스·콘텐츠·브랜딩·CRM), 누르면 STARL 상세 | 흰색 |
| 25–30초 | **채널·도구** (`skills-tools`) | 5개 분류, 별점 대신 "실무 N건"(적용 사례 수) | 민트 |
| 하단 | **About** (`about`) | 프리랜서 전환 이야기, 경력, 협업 4단계, 가능한 업무·리드타임·시작 가격 | 연보라 |
| 하단 | **Contact** (`contact`) | 이메일·문의 폼·15분 미팅, 한국어/영문 이력서, 문의 폼 | 짙은 남색 |
| 상시 | 헤더 오른쪽 "프로젝트 문의" + 휴대폰 화면 하단 고정 바(메일·이력서·문의) | | 코랄 |

## 강의 4단계와 구현

| 단계 | 강의에서 요청한 것 | 이 페이지 |
| --- | --- | --- |
| 1. 뼈대 | 섹션 `hero-introduction`, `performance-metrics`, `case-studies`, `skills-tools`, `about`, `contact` | 이 id 그대로 사용. 메뉴·CTA·테스트가 모두 이 id로 이동 |
| 2. 기능 | [프로젝트 수]를 **지난 3년 성과 목록**으로 | `performance-metrics`에 2026·2025·2024년 카드. 해마다 프로젝트 수와 대표 결과 3줄. 세 해의 합(47건)이 Proof Bar의 프로젝트 수와 같은지 테스트가 확인 |
| 2. 기능 | 케이스의 Before/After 지표를 **Hero로 옮겨 차트로** (라이브러리 없이) | SVG를 직접 그린 덤벨 차트. 지표마다 단위가 달라(%, 원, 회) **Before를 100으로 맞춘 지수**로 한 축에 놓고 실제 값은 글자로 함께 표시. 마우스·Tab으로 점을 고르면 툴팁, "표로 보기"로 같은 내용을 표로. 창 크기가 바뀌면 다시 그림 |
| 3. 디자인 | 워드프레스 포트폴리오 테마 느낌, 섹션별 색 톤 | 넓은 여백, 큰 숫자, 카드형 케이스, 섹션마다 다른 배경·강조색(위 표). 다크 모드도 섹션별로 맞춤 |
| 4. 점검 | PRD를 지켰는지, 링크가 모두 동작하는지 | 아래 [PRD 체크리스트](#prd-체크리스트), 테스트가 내부 링크·이력서 링크·케이스 링크를 모두 따라가 확인 |

## 사용법

- **케이스 보기**: 카드를 누르면 상세 창이 열리고 주소가 `#case/fashion-roas`처럼 바뀝니다. 상세 창에서 할 수 있는 것은 이렇습니다.
  - **링크 복사**로 그 케이스 주소를 복사해 공유합니다. 그 주소로 들어오면 상세 창이 바로 열립니다.
  - **이전/다음**으로 옆 케이스로 넘어갑니다. 필터를 걸어 두었으면 그 안에서만 넘어갑니다.
  - `Esc`, 닫기 버튼, 바깥 클릭, 브라우저 **뒤로 가기** 중 무엇으로든 닫힙니다. 닫으면 원래 보던 카드로 포커스가 돌아갑니다.
- **필터**: 퍼포먼스·콘텐츠·브랜딩·CRM 버튼에 케이스 개수가 함께 보입니다.
- **문의 폼**: 이름·연락처·의뢰 유형·내용(20자 이상)은 꼭 적어야 합니다. 보내면 기본으로 **메일 앱이 열리고 제목과 내용이 채워집니다**. 메일 앱이 없는 컴퓨터를 위해 그 아래 "복사해서 보낼 내용" 칸과 복사 버튼이 나옵니다. Formspree 주소를 설정하면 메일 앱 없이 바로 전송됩니다([아래](#문의-폼을-바로-전송으로-formspree)).
- **이력서**: 한국어·영문 PDF를 받거나, `resume.html`을 열어 브라우저의 인쇄 → PDF로 저장합니다.

## PRD 체크리스트

| PRD | 요구 | 상태 |
| --- | --- | --- |
| 4 | 30초 설계 순서 (Hero → Proof → Cases → Skills, CTA 상시) | 구현 |
| 4 | 숫자 우선: "지표 + 변화율 + 기간" | 구현. 케이스 지표의 변화율이 Before → After 계산과 1%p 안에서 맞는지 `node --test`가 검사 |
| 4 | 스크롤 없이 대표 성과 3개 | 구현. 1440×900, 375×812(하단 바 제외)에서 첫 화면에 보이는지 화면 테스트로 확인 |
| 4 | 점진적 심화 | 카드는 요약, 상세는 클릭 시 창으로 열림. 창마다 고유 주소(`#case/slug`)가 있어 개별 페이지처럼 공유 가능 |
| F-01 | 이름·포지셔닝·지표 3개 카운트업·CTA 2개, 템플릿 `{업종} {채널} 퍼포먼스 마케터 — {대표성과}를 만든 {경력}년차` | 구현. 문장은 `content.js`의 네 칸으로 자동 생성(을/를도 자동). Hero에 이미지 없음(텍스트 우선) |
| F-02 | 로고 그레이스케일 스트립(NDA 시 업종명), 누적 광고비·프로젝트 수·경력 | 업종명 표기로 구현. 가상 인물이라 실제 로고는 넣지 않음 |
| F-03 | 카드 필드(썸네일·클라이언트·역할·기간·Before→After·채널), 3~6개, 필터 4종, STARL 상세, Result에 그래프 1개 이상 | 구현. 썸네일은 이미지가 없으면 대표 변화율과 막대로 자동 생성. Result마다 지표 그래프 |
| F-04 | 카테고리별 태그, 숙련도는 "실무 적용 사례 수" | 구현 |
| F-05 | 헤더 고정 버튼 + 모바일 하단 바, 이메일(제목 자동)·폼·캘린들리, 폼 6칸, honeypot + rate limit | 구현. 미팅 주소가 비어 있으면 "준비 중"으로 표시. 횟수 제한은 브라우저에서 1분에 1번·하루 5번 |
| F-06 | 한국어/영문 PDF, 다운로드 이벤트 | 구현 (`assets/resume-ko.pdf`, `resume-en.pdf`, `resume_download`) |
| F-07 | 전환 스토리, 협업 4단계, 업무 범위·리드타임, **하단 배치** | 구현 |
| F-08 | GA4 + GTM, 이벤트 `hero_cta_click` `case_card_open` `resume_download` `contact_submit` `scroll_75`, 섹션별 체류 시간 | 구현. ID를 넣었을 때만 켜짐(기본 꺼짐). 체류 시간은 `section_dwell` 이벤트 |
| 6.1·6.2 | Next.js·Vercel, `/case/[slug]`·`/resume`·`/api/contact` | **바꿔서 구현** ([왜 Next.js가 아닌가](#왜-nextjs가-아니라-정적-html인가)) |
| 6.3 | 케이스 데이터 모델 | `content.js`의 `cases`가 같은 필드를 씀. 낮을수록 좋은 지표용 `better: 'lower'`만 추가 |
| 6.4 | 이미지 최적화, 한글 서브셋 폰트, 번들 최소화 | 이미지 없음, Pretendard 동적 서브셋, 외부 JS 라이브러리 없음. **Lighthouse 점수는 재지 않음** |
| 6.5 | AA 대비, 포커스 링, alt, `title = {이름} \| {포지셔닝}`, OG 이미지, JSON-LD Person + WebSite, h1→h2→h3 | 구현. OG 이미지는 `tools/make_assets.py`가 만든 `assets/og.png`(1200×630) |
| 6.6 | 640/768/1024/1280, 카드 1→2→3열, 모바일 하단 바 | 구현 (639px 이하 1열, 1023px 이하 2열, 767px 이하 하단 바, 1280px 이상은 본문 폭 고정) |
| 6.7 | 폼 내용을 저장하지 않음, API 키는 서버에서만 | 폼 내용은 저장하지 않음(횟수 제한용으로 보낸 시각만 브라우저에 저장). 키가 필요한 기능 없음 |
| 9 | `lastUpdated` 노출, 기간·기준 명시, 모션 300ms 이내, `prefers-reduced-motion` | 구현. 동작 줄이기를 켜면 카운트업 없이 최종 값만 |
| 2.2·7·8 | 성공 지표 측정, 마일스톤, 지인 5명 30초 테스트 | 사람이 직접 할 일이라 **하지 않음** |

## 내 포트폴리오로 바꾸기

페이지에 보이는 글과 숫자는 모두 **`js/content.js` 한 파일**에 있습니다. `index.html`과 `resume.html`은 이 파일을 읽어 화면을 그립니다.

1. **`js/content.js`를 열어 내용을 바꿉니다.** 파일 맨 위 주석에 규칙이 있습니다.
   - `person` 이름·직함·메일·경력 연차, `hero.positioning` 네 칸(업종·채널·대표성과·연차), `hero.kpis` 3개(값·이름·기준)
   - `proof`(업종·숫자), `performance.years`(지난 3년, 세 해 프로젝트 수의 합 = Proof Bar의 프로젝트 수)
   - `cases` 3~6개. `slug`는 영어 소문자·숫자·하이픈이고 주소에 쓰입니다. `period`는 `2025.03 – 2025.08` 형식, `metrics`는 1~3개입니다. CPA·해지율처럼 **낮을수록 좋은 지표에는 `better: 'lower'`**를 적습니다.
   - `hero.chart.cases`에는 Hero 차트에 넣을 케이스의 `slug`를 2~6개 적습니다.
   - `skills`, `about`, `experience`, `resumeEn`(영문 이력서)
   - NDA가 있는 회사는 "업종 + A사"처럼 적습니다(PRD 9장).
2. **`meta`를 바꿉니다.** `siteUrl`은 내 페이지 주소, `lastUpdated`는 오늘 날짜로 둡니다. **`isExample: false`**로 바꾸면 "예시" 표시와 가상 데이터 안내가 사라집니다.
3. **`index.html` 머리말을 맞춥니다.** 맨 위 주석이 붙은 `<title>`, `description`, `canonical`, `og:*` 줄입니다. 링크 미리보기(카카오톡·슬랙)는 자바스크립트를 실행하지 않기 때문에 이 값은 직접 적어야 합니다.
4. **검사합니다.** `Web-02` 폴더에서 `node --test`를 실행합니다. 변화율 계산이 틀렸거나 칸이 비었으면 "fashion-roas / ROAS: delta +120%가 계산값 +133%와 다름"처럼 고칠 곳을 알려 줍니다.
5. **이력서 PDF와 OG 이미지를 다시 만듭니다.** `python tools/make_assets.py`를 실행합니다(Playwright·Chrome 필요). 아니면 `resume.html`을 열어 인쇄 → PDF로 저장 → `assets/resume-ko.pdf`로 바꿔 넣어도 됩니다.
6. (선택) **사진 넣기.** 케이스의 `thumbnail`(카드)과 `images`(상세의 Result 아래)에 `assets/cases/파일.webp` 같은 경로를 적습니다. `images`는 문자열이나 `{ src, alt, caption }`로 적고, 개인정보와 민감한 수치는 가린 뒤 올립니다.
7. (선택) 아래 문의 폼·미팅·분석을 설정합니다.
8. GitHub에 올리고 Pages를 켜면 주소가 생깁니다.

### 문의 폼을 바로 전송으로 (Formspree)

1. [formspree.io](https://formspree.io)에서 폼을 만들고 `https://formspree.io/f/xxxxxxx` 주소를 받습니다.
2. `content.js`의 `contact.formEndpoint`에 그 주소를 넣습니다.

폼 아래 안내가 "바로 전송"으로 바뀌고, 이름·회사·연락처·유형·예산·내용·제목이 JSON으로 전송됩니다. 전송에 실패하면 메일로 보낼 수 있게 내용과 복사 버튼을 보여 줍니다. 비워 두면 메일 앱으로 내용을 옮기는 방식입니다. 서버 쪽 스팸 차단은 Formspree 기능을 씁니다. 페이지에도 honeypot 칸과 횟수 제한이 따로 있습니다.

`contact.meetingUrl`에 캘린들리 같은 예약 주소를 넣으면 "15분 미팅 예약"이 켜집니다.

### 방문 분석 (GA4 / GTM)

`content.js`의 `analytics.ga4Id`에 `G-XXXXXXX`를, 또는 `gtmId`에 `GTM-XXXXXX`를 넣으면 그때만 Google 스크립트를 불러옵니다. 기본은 꺼져 있어 외부 요청이 없습니다.

| 이벤트 | 언제 | 함께 보내는 값 |
| --- | --- | --- |
| `hero_cta_click` | Hero·헤더·하단 바의 문의 버튼, Hero의 이력서 버튼 | `cta`(contact·resume), `cta_location`(hero·header·sticky·sticky-mail) |
| `case_card_open` | 케이스 상세가 열릴 때 | `case_slug`, `case_category`, `open_from`(card·shared_link) |
| `resume_download` | 이력서 PDF 링크 | `resume_lang`(ko·en), `file` |
| `contact_submit` | 문의를 보냈을 때 | `method`(form = Formspree 전송, mailto = 메일 앱), `request_type` |
| `scroll_75` | 페이지 75%까지 내렸을 때 (한 번) | `percent` |
| `section_dwell` | 탭을 떠날 때 섹션별 머문 시간 | `section_id`, `seconds` |

분석을 켜지 않아도 브라우저 개발자 도구에서 `window.portfolioEvents`로 기록된 이벤트를 볼 수 있습니다.

## 왜 Next.js가 아니라 정적 HTML인가

PRD는 Next.js + Vercel을 권하지만, 이 과제는 **GitHub Pages에서 빌드 없이** 돌아가고 **더블 클릭으로도** 열려야 했습니다. PRD가 Next.js를 고른 이유를 하나씩 다른 방법으로 채웠습니다.

| PRD가 Next.js에 기대한 것 | 여기서 한 방법 |
| --- | --- |
| SSG로 빠른 첫 화면 | 처음부터 정적 파일. 프레임워크 JS가 없어 더 가벼움. 이미지 없는 텍스트 Hero |
| SEO 메타 제어 | `index.html`에 title·description·OG를 직접 적고, `content.js`와 맞는지 테스트로 확인. JSON-LD는 `content.js`로 생성 |
| `/case/[slug]` 상세 페이지 | `index.html#case/slug` 주소로 상세 창. 공유·뒤로 가기·새로고침 모두 동작 |
| `/resume` | `resume.html` (인쇄용 A4, `?lang=en`) |
| `/api/contact` + Resend/Formspree | 서버가 없으므로 mailto(기본) 또는 Formspree로 직접 전송 |
| MDX/JSON 콘텐츠 | `js/content.js` 한 파일 (`fetch` 없이 `<script>`로 불러야 `file://`에서도 열림) |
| `@vercel/og` OG 이미지 | `tools/og.html`을 Playwright로 찍어 `assets/og.png` 생성 |
| Framer Motion | CSS와 짧은 자바스크립트(카운트업 300ms). 동작 줄이기 설정 존중 |

나중에 Next.js로 옮기려면 `content.js`를 JSON으로, `portfolio.js`(계산·검사 함수)를 그대로 가져가면 됩니다.

## 파일 구성

```
Web-02/
├── index.html          포트폴리오 (머리말 SEO, 섹션 뼈대, 케이스 상세 창)
├── resume.html         인쇄용 이력서 (한국어 / ?lang=en 영문)
├── PRD.md              수업 PRD 원본 (수정하지 않음)
├── css/style.css       섹션별 색, 반응형, 다크 모드, 인쇄
├── css/resume.css      이력서 A4 인쇄 스타일
├── js/content.js       ★ 내용 전부 (여기만 고치면 됨)
├── js/portfolio.js     화면과 상관없는 계산 (카운트업, 변화율, 폼 검사, mailto, 횟수 제한, JSON-LD, 내용 검사기)
├── js/app.js           화면 그리기와 이벤트 (차트, 필터, 상세 창, 폼, 분석)
├── js/resume.js        이력서 그리기
├── assets/             resume-ko.pdf, resume-en.pdf, og.png (make_assets.py로 생성)
├── tools/
│   ├── og.html         OG 이미지 원본 (1200×630)
│   └── make_assets.py  이력서 PDF 2개와 OG 이미지를 만듦
└── tests/
    ├── content.test.js 내용 규칙·계산 테스트 (Node 내장 테스트)
    └── smoke.py        실제 Chrome으로 여는 화면 테스트 (Playwright)
```

글자는 모두 `textContent`로 넣습니다(`innerHTML` 금지). `content.js`에 HTML이 섞여도 글자로만 보이고, 테스트가 화면 코드에 `innerHTML`·`eval`이 없는지 확인합니다.

## 테스트

```bash
cd Web-02
node --test                    # 내용·계산 테스트 16개 (Node 18 이상)

pip install playwright         # 처음 한 번 (Chrome이 설치돼 있으면 브라우저는 따로 안 받아도 됨)
python tests/smoke.py          # 화면 테스트 59개
python tests/smoke.py --shots 폴더   # 1440px·375px·다크 모드·상세 창·차트 사진 저장
python tools/make_assets.py    # 이력서 PDF·OG 이미지 다시 만들기
```

화면 테스트는 headless Chrome을 한 번 띄워 아래를 확인하고 바로 닫습니다.

- 콘솔 오류가 없는지, 1440px·375px에서 가로로 넘치지 않는지, 다크 모드가 적용되는지
- 대표 지표가 첫 화면에 보이는지, 차트의 툴팁과 표 보기가 되는지
- 필터, 상세 창(주소, 이전/다음, 링크 복사, Esc·뒤로 가기로 닫기, 공유 주소로 열기, 없는 주소 안내)
- 폼: 필수·형식 오류, mailto 제목·내용, 1분 제한, honeypot. 메일 앱은 실제로 열지 않습니다.
- Formspree와 GA4를 켰을 때 전송과 이벤트. 가짜 서버로 가로채서 확인하므로 실제로 보내지는 않습니다.
- 전송 실패 안내, 내부 링크·이력서 파일, `rel=noopener`, JSON-LD
- `file://`로 열어도 되는지, 동작 줄이기 설정, 기본 설정에서 GA 요청이 없는지

## 알려진 한계

- Lighthouse 성능 점수(PRD 목표: 모바일 90점)는 재지 않았습니다.
- 횟수 제한은 브라우저 저장소 기준이라 저장소를 지우면 풀립니다. 진짜 스팸 차단은 Formspree 같은 서버 쪽 기능이 맡습니다.
- GTM 모드는 코드만 있고 실제 컨테이너로는 시험하지 않았습니다(GA4 모드는 가짜 서버로 확인).
- 링크 미리보기용 머리말(`index.html`)은 `content.js`를 바꿔도 자동으로 바뀌지 않습니다. 3단계처럼 직접 맞춰야 하고, 테스트가 다르면 알려 줍니다.
