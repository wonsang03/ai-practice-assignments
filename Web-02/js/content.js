/**
 * 포트폴리오 내용 — 이 파일 하나만 고치면 페이지 전체(index.html, resume.html)가 바뀝니다.
 *
 * ⚠ 지금 들어 있는 인물·회사·수치는 모두 가상의 예시입니다. 실존 인물·브랜드와 관계없습니다.
 *   자기 내용으로 바꾸는 순서는 README.md의 "내 포트폴리오로 바꾸기"를 보세요.
 *
 * 규칙 (tests/content.test.js 가 검사합니다)
 *  - 성과 문장은 "지표 + 변화율 + 기간" (예: 인스타그램 팔로워 1.2만 → 4.8만, 6개월, +300%)
 *  - metrics의 delta는 before → after 로 계산한 변화율과 1%p 안에서 같아야 합니다.
 *  - 낮을수록 좋은 지표(CPA, 해지율 등)는 better: 'lower' 를 적습니다.
 *  - 지난 3년 프로젝트 수의 합 = proof.stats 의 담당 프로젝트 수
 */
(function (root) {
  'use strict';

  const content = {
    meta: {
      siteUrl: 'https://wonsang03.github.io/ai-practice-assignments/Web-02/',
      lastUpdated: '2026-12-08',
      isExample: true,
      exampleNotice: '이 페이지의 인물·회사·수치는 모두 수업용으로 만든 가상의 예시입니다. 실존 인물·브랜드와 관계없습니다.',
      howToEditUrl: 'https://github.com/wonsang03/ai-practice-assignments/tree/main/Web-02#내-포트폴리오로-바꾸기',
    },

    person: {
      name: '윤가온',
      nameEn: 'Gaon Yoon',
      jobTitle: '퍼포먼스 마케터 (프리랜서)',
      location: '서울',
      email: 'hello@example.com',
      years: 7,
      availability: '2027년 1월 둘째 주부터 새 프로젝트 가능',
    },

    hero: {
      // 포지셔닝 문장 템플릿: {업종} {채널} 퍼포먼스 마케터 — {대표성과}를 만든 {경력}년차
      positioning: { industry: '이커머스·앱', channel: '메타·구글', achievement: '평균 ROAS 2.6배', years: 7 },
      summary: '광고비를 쓰는 사람이 아니라 남는 매출을 만드는 사람입니다. 측정부터 바로잡고, 2주 단위 실험으로 숫자를 증명합니다.',
      kpis: [
        { value: '2.6배', label: '평균 ROAS 개선', note: '퍼포먼스 6개 캠페인, 집행 전후 3개월 비교' },
        { value: '−41%', label: '평균 CPA 절감', note: 'D2C·앱 4개 캠페인, 동기간 대비' },
        { value: '38억 원', label: '직접 운영한 광고비', note: '2019–2026 누적' },
      ],
      chart: {
        title: '케이스별 핵심 지표 Before → After',
        note: '지표마다 단위가 달라 Before를 100으로 맞춘 지수로 그렸습니다. 숫자는 실제 값입니다.',
        cases: ['fashion-roas', 'saas-branding', 'beauty-crm', 'fintech-install'],
      },
    },

    proof: {
      title: '함께한 업종',
      // NDA 때문에 회사 이름 대신 업종으로 적습니다.
      industries: ['패션 이커머스 A사', '구독형 밀키트 B사', '핀테크 앱 C사', '뷰티 D2C D사', 'B2B SaaS E사', '카페 프랜차이즈 F사', '여행 플랫폼 G사', '교육 스타트업 H사'],
      stats: [
        { value: '7년', label: '경력' },
        { value: '47건', label: '담당 프로젝트 (최근 3년)' },
        { value: '38억 원', label: '누적 운영 광고비' },
        { value: '83%', label: '재계약률' },
      ],
    },

    performance: {
      title: '숫자로 보는 성과',
      intro: '프로젝트 수보다 결과가 중요합니다. 지난 3년 동안 해마다 무엇을 바꿨는지 숫자로 정리했습니다.',
      tiles: [
        { value: '83%', label: '재계약률', note: '2024–2026 계약 29건 중 24건' },
        { value: '9개', label: '직접 운영한 광고·CRM 채널', note: '메타·구글·네이버·틱톡·Braze 등' },
        { value: '2주', label: '실험 한 사이클', note: '가설 → 집행 → 판정 → 다음 실험' },
      ],
      years: [
        {
          year: '2026', label: '1–11월', projects: 14,
          items: [
            'B2B SaaS E사 브랜드 검색량 월 880 → 2,640 (6개월, +200%)',
            '구독형 밀키트 B사 신규 가입 CAC 41,000원 → 28,300원 (6개월, −31%)',
            '교육 스타트업 H사 무료 체험 신청 단가 −27% (3개월)',
          ],
        },
        {
          year: '2025', label: '프리랜서 첫해', projects: 17,
          items: [
            '패션 이커머스 A사 ROAS 180% → 420% (6개월, +133%)',
            '핀테크 앱 C사 설치당 비용 3,200원 → 1,980원 (4개월, −38%)',
            '여행 플랫폼 G사 검색광고 전환율 2.1% → 3.4% (5개월, +62%)',
          ],
        },
        {
          year: '2024', label: '에이전시 마지막 해', projects: 16,
          items: [
            '뷰티 D2C D사 재구매율 22% → 34% (6개월, +55%)',
            '카페 프랜차이즈 F사 인스타그램 팔로워 1.2만 → 4.8만 (6개월, +300%)',
            '대행 계정 11개 GA4 이전·전환 측정 재설계 (3개월)',
          ],
        },
      ],
    },

    categories: { performance: '퍼포먼스', content: '콘텐츠', branding: '브랜딩', crm: 'CRM' },

    cases: [
      {
        slug: 'fashion-roas',
        title: '시즌 오프 대신 상시 수익 구조로',
        client: '패션 이커머스 A사',
        industry: '패션 이커머스',
        role: '퍼포먼스 리드 (디자이너 1명과 협업)',
        period: '2025.03 – 2025.08',
        channels: ['Meta Ads', 'Google Ads', 'GA4'],
        category: 'performance',
        headline: 'ROAS 180% → 420%, 6개월 동안 광고비는 그대로',
        metrics: [
          { label: 'ROAS', before: '180%', after: '420%', delta: '+133%' },
          { label: 'CPA', before: '24,000원', after: '13,900원', delta: '−42%', better: 'lower' },
          { label: '구매 전환율', before: '1.4%', after: '2.6%', delta: '+86%' },
        ],
        starl: {
          situation: '매출의 60%가 시즌 오프 할인 기간에 몰리고, 평소에는 광고비 대비 매출(ROAS)이 180%에 머물러 적자였습니다.',
          task: '월 광고비 3,000만 원을 늘리지 않고 6개월 안에 상시 ROAS 350%를 넘기는 것이 목표였습니다.',
          action: [
            '구매 이벤트가 두 번 잡히던 픽셀·GA4 설정을 고쳐 실제 ROAS부터 다시 쟀습니다.',
            '캠페인 27개를 구매 의도별 4개로 합쳐 학습 데이터를 모았습니다.',
            '소재를 "착용 후기 영상" 위주로 바꾸고 2주마다 3개씩 실험해 이긴 소재만 남겼습니다.',
            '재고가 적은 상품은 광고에서 자동으로 빠지도록 상품 피드 규칙을 만들었습니다.',
          ],
          result: '6개월 차에 상시 ROAS 420%, CPA 13,900원. 같은 광고비로 월 매출이 2.3배가 됐습니다.',
          learning: '성과가 안 나올 때 소재보다 먼저 볼 것은 측정입니다. 숫자가 틀리면 모든 최적화가 엉뚱한 방향으로 갑니다.',
        },
        thumbnail: '',
        images: [],
        confidential: true,
      },
      {
        slug: 'fintech-install',
        title: '설치는 싸게, 가입까지 이어지게',
        client: '핀테크 앱 C사',
        industry: '핀테크',
        role: '앱 마케팅 운영 (단독)',
        period: '2025.06 – 2025.09',
        channels: ['Google 앱 캠페인', 'Meta Ads', 'Amplitude'],
        category: 'performance',
        headline: '설치당 비용 −38%, 가입 전환율 18% → 27%',
        metrics: [
          { label: '설치당 비용(CPI)', before: '3,200원', after: '1,980원', delta: '−38%', better: 'lower' },
          { label: '가입 전환율', before: '18%', after: '27%', delta: '+50%' },
          { label: '7일 리텐션', before: '21%', after: '29%', delta: '+38%' },
        ],
        starl: {
          situation: '설치는 늘었지만 가입까지 가는 사람이 18%뿐이라, 설치당 비용이 낮아도 가입자 한 명을 얻는 비용은 비쌌습니다.',
          task: '4개월 안에 가입자당 비용을 30% 줄이기.',
          action: [
            '최적화 목표를 "설치"에서 "가입 완료"로 바꾸고, 가입 이벤트를 앱 캠페인에 연결했습니다.',
            'Amplitude로 가입 단계별 이탈을 보고 본인 인증 화면 안내 문구 실험을 제안했습니다.',
            '이탈이 큰 저가 매체 3곳을 끄고, 그 예산을 가입률이 높은 지면으로 옮겼습니다.',
          ],
          result: 'CPI 1,980원, 가입 전환율 27%. 가입자당 비용은 17,800원에서 7,300원으로 59% 줄었습니다.',
          learning: '싼 설치는 목표가 아닙니다. 광고 최적화 목표를 비즈니스 목표와 같은 이벤트에 걸어야 합니다.',
        },
        thumbnail: '',
        images: [],
        confidential: true,
      },
      {
        slug: 'cafe-content',
        title: '동네 카페를 찾아오는 이유 만들기',
        client: '카페 프랜차이즈 F사',
        industry: '외식 프랜차이즈',
        role: '콘텐츠 기획·운영 (촬영 외주 관리)',
        period: '2024.03 – 2024.08',
        channels: ['Instagram', '릴스', '네이버 플레이스'],
        category: 'content',
        headline: '인스타그램 팔로워 1.2만 → 4.8만 (6개월, +300%)',
        metrics: [
          { label: '인스타그램 팔로워', before: '1.2만', after: '4.8만', delta: '+300%' },
          { label: '릴스 평균 도달', before: '3,100', after: '18,600', delta: '+500%' },
          { label: '월 매장 쿠폰 사용', before: '420건', after: '1,350건', delta: '+221%' },
        ],
        starl: {
          situation: '메뉴 사진 위주의 계정이라 게시물 반응이 적고, 온라인 활동이 매장 방문으로 이어지는지 알 수 없었습니다.',
          task: '팔로워를 늘리면서 매장 방문까지 숫자로 확인하는 구조 만들기.',
          action: [
            '"바리스타가 알려 주는 홈카페" 릴스 시리즈를 주 3회 올렸습니다.',
            '지점별 쿠폰 코드를 만들어 콘텐츠가 실제 방문으로 이어지는지 쟀습니다.',
            '네이버 플레이스 소식과 인스타그램 게시물을 같은 주제로 맞춰 검색에서도 보이게 했습니다.',
          ],
          result: '6개월 만에 팔로워 4.8만, 릴스 평균 도달 18,600, 월 쿠폰 사용 1,350건.',
          learning: '콘텐츠 성과는 좋아요 수가 아니라 행동으로 재야 합니다. 쿠폰 코드 하나로 대화가 달라졌습니다.',
        },
        thumbnail: '',
        images: [],
        confidential: true,
      },
      {
        slug: 'saas-branding',
        title: '아무도 검색하지 않던 이름을 찾게 만들기',
        client: 'B2B SaaS E사',
        industry: 'B2B SaaS',
        role: '브랜드·수요 창출 마케팅 리드',
        period: '2026.01 – 2026.06',
        channels: ['LinkedIn Ads', '네이버 검색광고', '웨비나'],
        category: 'branding',
        headline: '브랜드 검색량 월 880 → 2,640 (6개월, +200%)',
        metrics: [
          { label: '월 브랜드 검색량', before: '880', after: '2,640', delta: '+200%' },
          { label: '월 데모 신청', before: '42건', after: '97건', delta: '+131%' },
          { label: '웨비나 참석률', before: '31%', after: '48%', delta: '+55%' },
        ],
        starl: {
          situation: '제품은 좋다는 평가를 받았지만 이름을 아는 사람이 적어, 광고를 끄면 문의가 바로 끊겼습니다.',
          task: '6개월 안에 브랜드 검색량 2배, 광고 없이 들어오는 데모 신청 늘리기.',
          action: [
            '고객 인터뷰 12건으로 "도입 전 가장 큰 걱정"을 찾아 메시지를 하나로 정했습니다.',
            '그 걱정을 다루는 월간 웨비나를 열고, 다시 보기 영상을 LinkedIn 광고 소재로 썼습니다.',
            '웨비나 신청자에게 3단계 메일을 보내 데모 신청으로 이어지게 했습니다.',
          ],
          result: '월 브랜드 검색량 2,640, 월 데모 신청 97건. 데모의 41%가 광고가 아닌 검색·직접 유입이었습니다.',
          learning: 'B2B 브랜딩은 멋진 슬로건보다 고객의 걱정 하나를 끝까지 풀어 주는 일관성입니다.',
        },
        thumbnail: '',
        images: [],
        confidential: true,
      },
      {
        slug: 'beauty-crm',
        title: '한 번 산 고객이 다시 오게',
        client: '뷰티 D2C D사',
        industry: '뷰티 D2C',
        role: 'CRM 설계·운영',
        period: '2024.05 – 2024.10',
        channels: ['Braze', '카카오 알림톡', '채널톡'],
        category: 'crm',
        headline: '재구매율 22% → 34%, 장바구니 복구 매출 2.6배',
        metrics: [
          { label: '90일 재구매율', before: '22%', after: '34%', delta: '+55%' },
          { label: '월 장바구니 복구 매출', before: '1,100만 원', after: '2,900만 원', delta: '+164%' },
          { label: '메시지 수신 거부율', before: '0.9%', after: '0.4%', delta: '−56%', better: 'lower' },
        ],
        starl: {
          situation: '신규 고객 유치에 예산의 90%를 쓰는데, 첫 구매 고객의 78%가 다시 오지 않았습니다.',
          task: '6개월 안에 90일 재구매율 30% 넘기기, 메시지 피로도는 낮추기.',
          action: [
            '제품 사용 주기(약 45일)에 맞춰 다 써 갈 즈음 알림이 가도록 여정을 짰습니다.',
            '장바구니 이탈 메시지를 1시간·1일·3일 세 번으로 나누고 두 번째부터 혜택을 다르게 했습니다.',
            '최근 30일 메시지를 4번 이상 받은 고객은 자동으로 쉬게 하는 규칙을 넣었습니다.',
          ],
          result: '90일 재구매율 34%, 월 장바구니 복구 매출 2,900만 원, 수신 거부율 0.4%.',
          learning: 'CRM은 많이 보내는 기술이 아니라 보내지 않을 때를 정하는 기술입니다.',
        },
        thumbnail: '',
        images: [],
        confidential: true,
      },
      {
        slug: 'mealkit-crm',
        title: '구독 해지를 막는 첫 30일',
        client: '구독형 밀키트 B사',
        industry: '구독 커머스',
        role: 'CRM·데이터 분석 (SQL)',
        period: '2026.03 – 2026.08',
        channels: ['Braze', 'Meta Ads', 'Looker Studio', 'SQL'],
        category: 'crm',
        headline: '월 해지율 9.8% → 6.1%, 고객 생애 가치 +37%',
        metrics: [
          { label: '월 구독 해지율', before: '9.8%', after: '6.1%', delta: '−38%', better: 'lower' },
          { label: '신규 가입 CAC', before: '41,000원', after: '28,300원', delta: '−31%', better: 'lower' },
          { label: '고객 생애 가치(LTV)', before: '18.2만 원', after: '24.9만 원', delta: '+37%' },
        ],
        starl: {
          situation: '가입은 꾸준했지만 해지한 고객의 절반이 첫 30일 안에 떠나, 광고로 채워도 고객 수가 늘지 않았습니다.',
          task: '첫 30일 해지를 줄여 월 해지율을 7% 아래로, 그 결과로 광고 효율까지 끌어올리기.',
          action: [
            'SQL로 해지 고객을 나눠 보니 "첫 배송 메뉴 선택을 안 한 고객"의 해지가 3배 높았습니다.',
            '가입 직후 메뉴 고르기를 돕는 3일 온보딩 메시지를 만들었습니다.',
            '오래 남는 고객과 닮은 사람을 찾도록 Meta 유사 타깃의 기준을 "가입자"에서 "3개월 유지 고객"으로 바꿨습니다.',
            '주간 해지·LTV 대시보드를 Looker Studio로 만들어 팀이 같은 숫자를 보게 했습니다.',
          ],
          result: '월 해지율 6.1%, 신규 가입 CAC 28,300원, LTV 24.9만 원.',
          learning: '광고 효율 문제처럼 보여도 원인이 유지에 있을 때가 많습니다. 퍼널의 끝을 보고 처음을 고쳤습니다.',
        },
        thumbnail: '',
        images: [],
        confidential: true,
      },
    ],

    skills: {
      note: '숫자는 실제로 써서 결과를 낸 프로젝트 수입니다(2019–2026). 별점 같은 자기 평가는 쓰지 않습니다.',
      groups: [
        { name: '광고 채널', items: [{ name: 'Meta 광고', cases: 23 }, { name: 'Google 광고', cases: 19 }, { name: '네이버 검색광고', cases: 11 }, { name: '틱톡 광고', cases: 6 }] },
        { name: '분석·측정', items: [{ name: 'GA4', cases: 31 }, { name: 'GTM', cases: 27 }, { name: 'Looker Studio', cases: 18 }, { name: 'Amplitude', cases: 9 }] },
        { name: 'CRM', items: [{ name: '카카오 알림톡', cases: 8 }, { name: 'Braze', cases: 7 }, { name: '채널톡', cases: 5 }] },
        { name: '제작', items: [{ name: 'Figma', cases: 15 }, { name: 'Premiere Pro', cases: 9 }] },
        { name: '기타', items: [{ name: 'Notion', cases: 30 }, { name: 'SQL', cases: 12 }] },
      ],
    },

    about: {
      title: '일하는 방식',
      story: [
        '인하우스 마케터로 4년, 디지털 에이전시에서 3년을 일했습니다. 여러 브랜드의 계정을 동시에 맡으면서 "광고를 잘 돌리는 것"보다 "무엇을 재고 무엇을 끌지 정하는 것"이 성과를 가른다는 걸 배웠습니다.',
        '2025년에 프리랜서로 독립했습니다. 한 번에 3개 브랜드까지만 맡아, 계정마다 직접 손대고 직접 설명합니다.',
      ],
      process: [
        { title: '진단', duration: '1주', desc: '광고 계정·GA4·CRM 데이터를 살펴 새는 곳과 잘못 재고 있는 곳을 찾습니다.' },
        { title: '설계', duration: '1주', desc: 'KPI 트리와 측정 계획, 첫 2주 실험 목록을 함께 정합니다.' },
        { title: '실행', duration: '2주 단위', desc: '실험을 돌리고 매주 금요일에 숫자와 다음 할 일을 짧게 공유합니다.' },
        { title: '회고', duration: '매월', desc: '무엇이 통했고 무엇을 버릴지 정리해 다음 달 계획으로 넘깁니다.' },
      ],
      services: [
        { name: '광고 계정 진단 리포트', leadTime: '5영업일', price: '150만 원부터' },
        { name: 'GA4·GTM 측정 설계', leadTime: '2주', price: '250만 원부터' },
        { name: '퍼포먼스 운영 대행 (월)', leadTime: '착수 1주', price: '월 350만 원부터' },
        { name: 'CRM 자동화 시나리오', leadTime: '3주', price: '400만 원부터' },
      ],
      priceNote: '광고비는 별도입니다. 범위가 정해지면 정확한 견적을 드립니다.',
    },

    experience: [
      { period: '2025.01 – 현재', org: '프리랜서', role: '퍼포먼스 마케터', desc: '이커머스·앱·B2B 브랜드 대상 운영 대행, 측정 설계, CRM 구축' },
      { period: '2022.01 – 2024.12', org: '디지털 에이전시 I사', role: '퍼포먼스팀 매니저', desc: '광고주 11곳 운영, GA4 이전 프로젝트 리드' },
      { period: '2018.03 – 2021.12', org: '라이프스타일 커머스 J사', role: '인하우스 마케터', desc: '메타·구글 광고 운영, 앱 출시 캠페인' },
    ],

    contact: {
      email: 'hello@example.com',
      subjectPrefix: '[포트폴리오 문의]',
      responseTime: '영업일 기준 24시간 안에 답장드립니다.',
      // Formspree 같은 폼 전송 주소를 넣으면 메일 앱 없이 바로 전송됩니다. 비워 두면 메일 앱으로 내용을 옮깁니다.
      formEndpoint: '',
      // 캘린들리 등 15분 미팅 예약 주소. 비워 두면 '준비 중'으로 보입니다.
      meetingUrl: '',
      requestTypes: ['퍼포먼스 운영 대행', '광고 계정 진단', 'GA4·GTM 측정 설계', 'CRM 자동화', '콘텐츠·브랜딩', '기타'],
      budgets: ['300만 원 미만', '300만–700만 원', '700만–1,500만 원', '1,500만 원 이상', '아직 정하지 않음'],
    },

    resume: {
      ko: 'assets/resume-ko.pdf',
      en: 'assets/resume-en.pdf',
      page: 'resume.html',
    },

    // 영문 이력서(resume.html?lang=en)에만 쓰는 내용
    resumeEn: {
      jobTitle: 'Performance Marketer (Freelance)',
      location: 'Seoul, Korea',
      summary: 'Performance marketer with 7 years in e-commerce, apps and B2B SaaS. Fixes measurement first, then proves impact through two-week experiments. Average ROAS 2.6x across six campaigns; KRW 3.8B in ad spend managed.',
      highlights: [
        'Fashion e-commerce: ROAS 180% → 420% in 6 months with flat budget',
        'Fintech app: cost per install −38%, sign-up rate 18% → 27% in 4 months',
        'Beauty D2C: 90-day repurchase rate 22% → 34% via lifecycle CRM',
        'B2B SaaS: branded search volume +200%, demo requests +131% in 6 months',
      ],
      experience: [
        { period: '2025.01 – Present', org: 'Freelance', role: 'Performance Marketer' },
        { period: '2022.01 – 2024.12', org: 'Digital Agency I', role: 'Performance Team Manager' },
        { period: '2018.03 – 2021.12', org: 'Lifestyle Commerce J', role: 'In-house Marketer' },
      ],
      skills: 'Meta Ads, Google Ads, Naver Search Ads, TikTok Ads, GA4, GTM, Looker Studio, Amplitude, Braze, SQL, Figma',
    },

    analytics: {
      // GA4 측정 ID(G-XXXXXXX) 또는 GTM 컨테이너 ID(GTM-XXXXXX)를 넣으면 이벤트 수집이 켜집니다. 기본은 꺼짐.
      ga4Id: '',
      gtmId: '',
    },
  };

  if (typeof module === 'object' && module.exports) module.exports = content;
  else root.PORTFOLIO = content;
})(typeof self !== 'undefined' ? self : this);
