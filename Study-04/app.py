"""냉장고를 부탁해 — 1단계 재료 인식 + 2단계 레시피 추천 + 3단계 로그인·레시피 저장·대시보드 (Streamlit)

실행: python -m streamlit run app.py
"""
import hmac
import os

import streamlit as st

from recipe import CUISINES, DIFFICULTIES, MAX_RECIPES, MAX_SERVINGS, RecipeOptions, RecipeParseError, generate_recipes
from recipe import clean_ingredients
from storage import DEMO_ID, AccountError, Store, StorageError, recipe_id
from vision import VisionError, escape_markdown, load_config, prepare_upload, recognize_ingredients

st.set_page_config(page_title="냉장고를 부탁해", page_icon=":material/kitchen:", layout="centered")

PAGE_HOME = ":material/space_dashboard: 대시보드"
PAGE_SCAN = ":material/photo_camera: 재료 인식"
PAGE_RECIPE = ":material/restaurant_menu: 레시피 추천"
PAGE_SAVED = ":material/bookmarks: 나의 레시피"
PAGE_PROFILE = ":material/person: 프로필"
PAGES = [PAGE_HOME, PAGE_SCAN, PAGE_RECIPE, PAGE_SAVED, PAGE_PROFILE]

# 디자인용 CSS만 넣는다. 모델이 만든 글자는 절대 HTML로 넣지 않는다(escape_markdown 사용).
# .st-key-<key> 는 st.container(key=...)에 Streamlit이 붙여 주는 클래스다.
# 따뜻한 색조: 테마 색은 루트 .streamlit/config.toml과 같게 유지해야 해서(클라우드) 여기서 반투명 주황·살구빛만 겹친다.
# 배경색을 고정하지 않고 rgba를 겹치므로 라이트·다크 모드 모두에서 읽힌다.
st.markdown(
    """
<style>
  .block-container { padding-top: 3.2rem; }
  .stApp {
    background-image: radial-gradient(1100px 420px at 50% -140px, rgba(251,146,60,.16), transparent 72%);
  }
  [data-testid="stSidebar"] > div:first-child {
    background-image: linear-gradient(180deg, rgba(249,115,22,.07), rgba(251,191,36,.03));
  }
  .st-key-hero, .st-key-landing {
    padding: 1.3rem 1.5rem 1.1rem; border-radius: 1rem;
    background: linear-gradient(125deg, rgba(249,115,22,.16), rgba(251,191,36,.10) 55%, rgba(244,63,94,.07));
    border: 1px solid rgba(249,115,22,.24);
  }
  .st-key-landing { padding: 1.8rem 1.8rem 1.4rem; }
  .st-key-landing h1 { letter-spacing: -.03em; padding-bottom: .2rem; }
  .st-key-landing h1 span[role="img"] { color: #f97316; }
  .st-key-hero h2 { padding: 0 0 .1rem; letter-spacing: -.02em; }
  .st-key-hero h2 span[role="img"] { color: #f97316; }
  [class*="st-key-empty"] { padding: 1.4rem .5rem 1rem; }
  [class*="st-key-empty"] [data-testid="stMarkdownContainer"] { text-align: center; }
  [class*="st-key-empty"] span[role="img"] {
    font-size: 2.4rem; color: #f97316; width: 4.2rem; height: 4.2rem; line-height: 4.2rem;
    border-radius: 50%; background: rgba(249,115,22,.10);
  }
  [class*="st-key-empty"] p { opacity: .75; }
  /* 소제목 아이콘은 주황색으로 통일 */
  [data-testid="stMarkdownContainer"] h4 span[role="img"] { color: #f97316; }
  [data-testid="stSidebar"] h3 span[role="img"] { color: #f97316; }
</style>
""",
    unsafe_allow_html=True,
)


def load_cloud_secrets():
    """Streamlit Community Cloud의 Secrets(BAZE_API_KEY 등)를 환경 변수로 옮긴다. 내 PC에서는 .env를 쓴다."""
    try:
        secrets = dict(st.secrets)
    except Exception:  # secrets.toml이 없으면(내 PC) 그냥 넘어간다
        return
    for name, value in secrets.items():
        if isinstance(value, (str, int, float)) and not os.getenv(name):
            os.environ[name] = str(value)


def password_gate():
    """APP_PASSWORD가 설정돼 있으면 비밀번호를 맞힌 사람만 쓰게 한다.

    인터넷에 올린 앱은 링크만 알면 누구나 열 수 있고, 요청마다 내 BAZE 크레딧이 쓰이기 때문이다.
    """
    expected = os.getenv("APP_PASSWORD", "").strip()
    if not expected or ss.get("authed"):
        return
    with st.container(key="hero"):
        st.markdown("## :material/lock: 냉장고를 부탁해")
        st.caption("이 앱은 AI 사용료가 드는 과제용 데모라 접속 비밀번호가 필요합니다. 비밀번호는 과제 제출 시 함께 안내합니다.")
    with st.form("login"):
        typed = st.text_input("접속 비밀번호", type="password")
        if st.form_submit_button("들어가기", icon=":material/login:", type="primary", width="stretch"):
            if hmac.compare_digest(typed.strip().encode(), expected.encode()):
                ss["authed"] = True
                st.rerun()
            st.error("비밀번호가 맞지 않습니다.", icon=":material/error:")
    st.stop()


load_cloud_secrets()
config = load_config()
ss = st.session_state
store = Store()
password_gate()


# ───── 3단계: 로그인 ─────
def start_session(user):
    """로그인(또는 데모 시작) 직후 세션을 준비한다. 선호 요리 종류는 레시피 추천의 기본값이 된다(F3-6)."""
    ss["user"] = user["id"]
    ss["opt_cuisine"] = user["favorite_cuisine"]
    ss["nav"] = PAGE_HOME


def start_demo():
    try:
        start_session(store.ensure_demo())
    except StorageError as e:
        st.toast(str(e), icon=":material/error:")


def logout():
    """로그아웃하면 이 브라우저에 남은 개인 데이터(재료·레시피·사진)를 모두 지운다. 접속 비밀번호 통과 기록만 남긴다."""
    for k in list(ss.keys()):
        if k != "authed":
            del ss[k]


def current_user():
    uid = ss.get("user")
    if not uid:
        return None
    user = store.get_user(uid) or (store.ensure_demo() if uid == DEMO_ID else None)
    if user is None:  # 계정 파일이 사라진 경우(클라우드 재시작 등)
        logout()
        st.toast("계정 정보를 찾을 수 없어 로그아웃했어요. 다시 가입하거나 '체험하기'로 시작해 주세요.", icon=":material/info:")
    return user


TRY_LABEL = "체험하기 (로그인 없이)"
LOGIN_HINT = "계정이 없다면 **회원가입** 탭에서 만들거나, 위의 **체험하기**를 눌러 바로 써 보세요."


def login_screen():
    """첫 화면. 처음 온 사람이 가장 많이 누를 '체험하기'를 맨 위 주 버튼으로, 로그인·가입은 그 아래에 둔다."""
    with st.container(key="landing"):
        st.markdown("# :material/kitchen: 냉장고를 부탁해")
        st.markdown("냉장고 사진 한 장으로 **재료를 찾고**, 그 재료로 **오늘 뭐 해 먹을지** 추천받아요.")
        with st.container(horizontal=True, gap="small"):
            for icon, text in (("photo_camera", "사진 올리기"), ("nutrition", "재료 인식"),
                               ("restaurant_menu", "레시피 추천"), ("bookmarks", "저장·요리 기록")):
                st.badge(text, icon=f":material/{icon}:", color="orange")
        st.button(TRY_LABEL, icon=":material/rocket_launch:", type="primary", width="stretch", on_click=start_demo,
                  key="try_demo")
        st.caption("가입 없이 바로 써 볼 수 있어요. 체험 계정은 여러 사람이 함께 쓰는 공용 계정이라, 저장한 레시피가 다른 사람에게도 보여요.")

    st.markdown("#### :material/account_circle: 내 계정으로 쓰기")
    st.caption("레시피를 나만 보관하고 요리 기록을 남기려면 로그인하거나 가입하세요.")
    login_tab, signup_tab = st.tabs([":material/login: 로그인", ":material/person_add: 회원가입"])
    with login_tab:
        with st.form("account_login"):
            username = st.text_input("아이디", key="login_id")
            password = st.text_input("비밀번호", type="password", key="login_pw")
            if st.form_submit_button("로그인", icon=":material/login:", width="stretch"):
                try:
                    start_session(store.login(username, password))
                    st.rerun()
                except AccountError as e:  # 어느 쪽이 틀렸는지는 말하지 않고, 다음에 할 일만 알려 준다
                    st.error(f"{e}  \n{LOGIN_HINT}", icon=":material/error:")
    with signup_tab:
        with st.form("account_signup"):
            username = st.text_input("아이디", key="signup_id", placeholder="영문 소문자·숫자·밑줄(_) 3~20자")
            password = st.text_input("비밀번호", type="password", key="signup_pw", placeholder="6자 이상")
            password2 = st.text_input("비밀번호 확인", type="password", key="signup_pw2", placeholder="한 번 더 입력")
            nickname = st.text_input("닉네임", key="signup_nick", max_chars=20, placeholder="화면에 보일 이름")
            st.caption("비밀번호 찾기 기능이 없으니 잊지 않을 비밀번호로 정해 주세요. 비밀번호는 암호화(해시)해서 저장해요.")
            if st.form_submit_button("가입하고 시작하기", icon=":material/person_add:", width="stretch"):
                try:
                    if password != password2:
                        raise AccountError("비밀번호와 비밀번호 확인이 서로 달라요. 두 칸에 같은 비밀번호를 입력해 주세요.")
                    start_session(store.sign_up(username, password, nickname))
                    st.rerun()
                except AccountError as e:
                    st.error(str(e), icon=":material/error:")
    st.stop()


user = current_user()
if user is None:
    login_screen()

ss.setdefault("nav", PAGE_HOME)
# 위젯 기본값은 여기서 한 번만 정한다(위젯에 default까지 주면 Streamlit이 경고를 띄움).
# 다른 화면으로 갔다 와도 지워지지 않게 매번 다시 저장해 둔다(Streamlit은 안 그려진 위젯 값을 버림).
for _k, _default in (("opt_cuisine", user["favorite_cuisine"]), ("opt_diff", "쉬움"), ("opt_servings", 2), ("opt_count", 2)):
    ss[_k] = ss.get(_k, _default)
if "pantry" in ss:
    ss["pantry"] = ss["pantry"]


def go(page):
    ss["nav"] = page


def go_to_recipes():
    """1단계 결과를 2단계 재료 목록으로 넘기고 레시피 화면으로 이동한다."""
    names = [it["name"] for it in ss.get("ingredients") or []]
    ss["pantry"] = clean_ingredients(ss.get("pantry", []) + names)
    ss["nav"] = PAGE_RECIPE


def hero(icon, title, subtitle, step=None):
    with st.container(key="hero"):
        st.markdown(f"## :material/{icon}: {title}")
        st.caption(subtitle)
        if step is None:
            return
        labels = [("looks_one", "재료 인식"), ("looks_two", "레시피 추천"), ("looks_3", "레시피 저장")]
        with st.container(horizontal=True, gap="small"):
            for i, (ic, text) in enumerate(labels):
                st.badge(text, icon=f":material/{ic}:", color="orange" if i == step else "gray")


def empty_state(key, icon, text):
    with st.container(key=f"empty_{key}"):
        st.markdown(f":material/{icon}:")
        st.markdown(text)


def badges(names, color):
    if not names:
        st.caption("없음")
        return
    with st.container(horizontal=True, gap="small"):
        for n in names:
            st.badge(escape_markdown(n), color=color)


# 오류 문구 뒤에 "지금 무엇을 하면 되는지"를 붙인다. 온라인 버전 사용자는 .env를 고칠 수 없으므로 관리자 안내도 함께.
ERROR_HINTS = {
    "config": "내 PC에서 실행 중이면 위 안내대로 `.env`를 고친 뒤 앱을 다시 켜 주세요. 온라인 버전이면 이 문구를 앱 관리자에게 알려 주세요.",
    "temporary": "잠시 뒤 같은 버튼을 다시 눌러 주세요. 크레딧을 아끼려고 자동으로 다시 보내지는 않아요.",
    "format": "같은 버튼을 한 번 더 누르면 대부분 해결돼요.",
}


def show_error(e):
    hint = ERROR_HINTS.get(getattr(e, "kind", ""))
    st.error(f"{e}  \n{hint}" if hint else str(e), icon=":material/error:")


# ───── 사이드바 ─────
with st.sidebar:
    st.markdown("### :material/kitchen: 냉장고를 부탁해")
    st.markdown(f":material/account_circle: **{escape_markdown(user['nickname'])}**")
    st.caption("체험 계정 · 여러 사람이 함께 쓰는 공용 계정이에요." if user["demo"] else f"아이디 {user['id']}")
    st.radio("메뉴", PAGES, key="nav", label_visibility="collapsed")
    st.divider()
    counts = st.empty()  # 화면을 다 그린 뒤 채운다(이번 실행에서 생긴 결과까지 반영)
    with st.expander("연결 설정", icon=":material/settings:"):
        st.write("BAZE API 키:", "설정됨" if config.api_key else "없음")
        st.caption("이미지 인식 모델")
        st.code(config.vision_model, language=None)
        st.caption("레시피 생성 모델")
        st.code(config.text_model, language=None)
        st.caption(".env의 VISION_MODEL / TEXT_MODEL로 바꿀 수 있습니다.")
    st.button("로그아웃", icon=":material/logout:", width="stretch", on_click=logout)

if store.recovered:
    st.warning(f"저장 파일이 깨져 있어 {', '.join(store.recovered)}로 옮겨 두고 새로 시작했습니다.", icon=":material/warning:")
if not config.api_key:
    st.warning("BAZE API 키가 없어 AI 기능(재료 인식·레시피 추천)이 꺼져 있습니다. 내 PC에서는 `.env` 파일의 `BAZE_API_KEY=` 뒤에 "
               "키를 붙여 넣고 앱을 다시 실행해 주세요. 온라인 버전이면 앱 관리자에게 알려 주세요. 저장한 레시피 보기는 그대로 쓸 수 있어요.",
               icon=":material/key_off:")


# ───── 3단계: 대시보드 ─────
def page_home():
    hero("space_dashboard", f"{escape_markdown(user['nickname'])}의 주방", "저장한 레시피와 요리 기록을 한눈에 봐요.")
    stats = store.dashboard(user["id"])
    c1, c2 = st.columns(2)
    c1.metric("저장한 레시피", f"{stats['saved']}개", border=True)
    c2.metric("요리 횟수", f"{stats['cooked']}번", border=True)

    if not stats["saved"]:
        with st.container(border=True):
            empty_state("home", "bookmark_add", "아직 저장한 레시피가 없어요.  \n레시피를 추천받고 마음에 드는 것을 **저장**해 보세요.")
            c1, c2 = st.columns(2)
            c1.button("냉장고 사진으로 시작", icon=":material/photo_camera:", type="primary", width="stretch",
                      on_click=go, args=(PAGE_SCAN,))
            c2.button("재료 직접 입력", icon=":material/edit:", width="stretch", on_click=go, args=(PAGE_RECIPE,))
        return

    with st.container(border=True):
        st.markdown("#### :material/nutrition: 자주 쓰는 재료")
        if stats["top_ingredients"]:
            with st.container(horizontal=True, gap="small"):
                for name, n in stats["top_ingredients"]:
                    st.badge(f"{escape_markdown(name)} · {n}", color="green")
            st.caption("저장한 레시피에 들어간 횟수예요. 소금·식용유 같은 기본 양념은 뺐어요.")
        else:
            st.caption("아직 없음")
    with st.container(border=True):
        st.markdown("#### :material/history: 최근 저장")
        for e in stats["recent"]:
            st.markdown(f"**{escape_markdown(e['recipe']['name'])}** · {e['saved_at'][:10]} · 요리 {e['cooked']}번")
        if stats["most_cooked"]:
            st.caption(f"가장 많이 만든 요리: {escape_markdown(stats['most_cooked']['recipe']['name'])} "
                       f"({stats['most_cooked']['cooked']}번)")
        st.button("나의 레시피 전체 보기", icon=":material/bookmarks:", width="stretch", on_click=go, args=(PAGE_SAVED,))


# ───── 1단계: 재료 인식 ─────
def page_scan():
    hero("photo_camera", "재료 인식", "냉장고 속 사진을 올리면 AI가 식재료를 찾아 줍니다.", 0)

    with st.container(border=True):
        st.markdown("#### :material/add_a_photo: 냉장고 사진")
        uploaded = st.file_uploader("냉장고 사진 (JPG · PNG · WEBP)", type=["jpg", "jpeg", "png", "webp"])
        photo = None
        if uploaded is None:
            ss.pop("photo_data", None)
        else:
            if ss.get("photo") != uploaded.file_id:
                # 새 사진: 이전 결과는 지우고, 사진은 이때 한 번만 바로 세우고 줄여 둔다(재실행마다 다시 하지 않게).
                ss["photo"] = uploaded.file_id
                ss.pop("ingredients", None)
                try:
                    ss["photo_data"], ss["photo_error"] = prepare_upload(uploaded.getvalue(), uploaded.type or "image/jpeg"), ""
                except VisionError as e:  # 확장자만 사진인 파일 등 — 화면이 멈추지 않게 안내만 한다
                    ss["photo_data"], ss["photo_error"] = None, str(e)
            photo = ss.get("photo_data")
            if photo:
                st.image(photo[2], width="stretch")
            else:
                st.error(ss.get("photo_error") or "사진을 다시 올려 주세요.", icon=":material/broken_image:")
        start = st.button("재료 인식 시작", icon=":material/search:", type="primary", width="stretch",
                          disabled=photo is None or not config.api_key)

    if start and photo:
        with st.spinner("AI가 사진을 살펴보는 중입니다... (보통 10초 안팎)"):
            try:
                ss["ingredients"] = recognize_ingredients(photo[0], photo[1], config)
            except VisionError as e:
                show_error(e)

    with st.container(border=True):
        st.markdown("#### :material/nutrition: 인식한 재료")
        items = ss.get("ingredients")
        if items is None:
            empty_state("scan", "image_search", "사진을 올리고 **재료 인식 시작**을 눌러 주세요.")
        elif not items:
            st.info("사진에서 식재료를 찾지 못했습니다. 냉장고 안이 잘 보이는 사진으로 다시 시도해 주세요.", icon=":material/info:")
        else:
            st.success(f"재료 {len(items)}가지를 찾았습니다.", icon=":material/check_circle:")
            badges([it["name"] for it in items], "green")
            # 모델이 만든 글자는 마크다운으로 해석하지 않도록 표로 보여 준다
            st.dataframe([{"재료": it["name"], "양": it["quantity"], "상태": it["state"]} for it in items],
                         hide_index=True, width="stretch")
            st.caption("AI 인식 결과는 틀릴 수 있습니다. 다음 화면에서 재료를 고칠 수 있어요.")
            st.button("이 재료로 레시피 추천받기", icon=":material/arrow_forward:", type="primary", width="stretch",
                      on_click=go_to_recipes)


# ───── 2단계: 레시피 추천 ─────
def recipe_body(r, servings):
    """레시피 내용(태그·재료·조리 순서). 추천 카드와 나의 레시피에서 같이 쓴다."""
    if r["summary"]:
        st.caption(escape_markdown(r["summary"]))
    with st.container(horizontal=True, gap="small"):
        if r["minutes"]:
            st.badge(f"{r['minutes']}분", icon=":material/schedule:", color="blue")
        if r["difficulty"]:
            st.badge(r["difficulty"], icon=":material/signal_cellular_alt:", color="violet")
        if servings:
            st.badge(f"{servings}인분", icon=":material/group:", color="gray")
    st.markdown("**:material/check_circle: 가진 재료**")
    badges(r["have"], "green")
    st.markdown("**:material/shopping_cart: 추가로 필요**")
    badges(r["need"], "orange")
    st.markdown("**:material/format_list_numbered: 조리 순서**")
    for i, step in enumerate(r["steps"], 1):
        st.markdown(f"**{i}.** {escape_markdown(step)}")


def save_recipe(r, servings):
    try:
        _, created = store.save_recipe(user["id"], r, servings)
    except StorageError as e:
        st.toast(str(e), icon=":material/error:")
        return
    if created:
        st.toast("나의 레시피에 저장했어요.", icon=":material/bookmark_added:")
    else:
        st.toast("이미 저장한 레시피예요.", icon=":material/info:")


def recipe_card(r, servings, saved, index):
    with st.container(border=True):
        title, action = st.columns([3, 1], vertical_alignment="center")
        title.markdown(f"#### {escape_markdown(r['name'])}")
        if saved:
            action.button("저장됨", icon=":material/bookmark_added:", key=f"save_{index}", disabled=True, width="stretch")
        else:
            action.button("저장", icon=":material/bookmark_add:", key=f"save_{index}", width="stretch",
                          on_click=save_recipe, args=(r, servings))
        recipe_body(r, servings)


def page_recipe():
    hero("restaurant_menu", "레시피 추천", "가진 재료 위주로, 부족한 재료는 최소한으로 쓰는 요리를 추천해 드려요.", 1)
    recognized = [it["name"] for it in ss.get("ingredients") or []]
    ss.setdefault("pantry", recognized)

    with st.container(border=True):
        st.markdown("#### :material/shopping_basket: 재료")
        pantry = st.multiselect(
            "재료", clean_ingredients(recognized + ss.get("pantry", [])), key="pantry",
            accept_new_options=True, placeholder="재료 이름을 입력하고 Enter", label_visibility="collapsed",
        )
        st.caption("✕로 빼고, 입력해서 추가하세요. 사진 없이 직접 입력해도 됩니다.")

    with st.container(border=True):
        st.markdown("#### :material/tune: 조건")
        cuisine = st.pills("요리 종류", CUISINES, required=True, key="opt_cuisine")
        difficulty = st.pills("난이도", DIFFICULTIES, required=True, key="opt_diff")
        count = st.pills("레시피 개수", list(range(1, MAX_RECIPES + 1)), required=True,
                         format_func=lambda n: f"{n}개", key="opt_count")
        servings = st.select_slider("인원", options=list(range(1, MAX_SERVINGS + 1)),
                                    format_func=lambda n: f"{n}명", key="opt_servings")
        st.caption("요리 종류 기본값은 프로필의 '선호 요리 종류'에서 바꿀 수 있어요.")

    go_btn = st.button("레시피 추천받기", icon=":material/auto_awesome:", type="primary", width="stretch",
                       disabled=not clean_ingredients(pantry) or not config.api_key)

    if go_btn:
        opts = RecipeOptions(cuisine or "상관없음", difficulty or "쉬움", servings, count or 2)
        with st.spinner("AI가 레시피를 고민하는 중입니다..."):
            try:
                ss["recipes"] = generate_recipes(pantry, opts, config)
                ss["recipe_servings"] = opts.normalized().servings
                ss.pop("recipe_raw", None)
            except RecipeParseError as e:
                ss["recipes"], ss["recipe_raw"] = [], e.raw
                show_error(e)
            except VisionError as e:
                show_error(e)

    recipes = ss.get("recipes")
    if ss.get("recipe_raw"):
        with st.expander("모델이 보낸 원문 보기", icon=":material/code:"):
            st.code(ss["recipe_raw"], language=None)
    if recipes:
        saved_ids = store.saved_ids(user["id"])
        st.markdown(f"#### :material/menu_book: 추천 레시피 {len(recipes)}개")
        for i, r in enumerate(recipes):
            recipe_card(r, ss.get("recipe_servings", servings), recipe_id(r) in saved_ids, i)
        st.caption("AI가 만든 레시피입니다. 알레르기 재료와 익힘 정도는 직접 확인해 주세요.")
    elif recipes is None and not go_btn:
        with st.container(border=True):
            empty_state("recipe", "skillet", "재료와 조건을 고르고 **레시피 추천받기**를 눌러 주세요.")


# ───── 3단계: 나의 레시피 ─────
def cooked_once(rid, name):
    count = store.mark_cooked(user["id"], rid)
    if count is None:
        st.toast("레시피를 찾을 수 없습니다. 이미 지웠을 수 있어요.", icon=":material/info:")
    else:  # 토스트도 마크다운을 해석하므로 모델이 만든 이름은 escape_markdown
        st.toast(f"{escape_markdown(name)} — 요리 {count}번째! 잘하셨어요.", icon=":material/celebration:")


def ask_delete(rid):
    ss["confirm_delete"] = rid


def cancel_delete():
    ss.pop("confirm_delete", None)


def delete_saved(rid, name):
    ss.pop("confirm_delete", None)
    if store.delete_recipe(user["id"], rid):
        st.toast(f"{escape_markdown(name)}을(를) 지웠어요.", icon=":material/delete:")


def page_saved():
    hero("bookmarks", "나의 레시피", "저장한 레시피를 펼쳐 보고, 만들어 본 요리는 기록해 두세요.", 2)
    entries = store.list_recipes(user["id"])
    if not entries:
        with st.container(border=True):
            empty_state("saved", "bookmark_add", "아직 저장한 레시피가 없어요.  \n레시피 추천 화면에서 마음에 드는 레시피의 **저장**을 눌러 보세요.")
            st.button("레시피 추천받으러 가기", icon=":material/restaurant_menu:", type="primary", width="stretch",
                      on_click=go, args=(PAGE_RECIPE,))
        return
    st.caption(f"모두 {len(entries)}개 · 최근 저장한 순")
    for e in entries:
        r = e["recipe"]
        # 라벨은 바뀌지 않게 둔다(요리 횟수를 넣으면 '만들어 봤어요'를 누를 때 라벨이 바뀌어 접혀 버림).
        # key + on_change="rerun"으로 펼침 상태를 세션에 두고, 펼친 레시피만 내용을 그린다(접힌 것까지 다 그리면 느림).
        exp = st.expander(f"**{escape_markdown(r['name'])}**", icon=":material/restaurant:",
                          key=f"open_{e['id']}", on_change="rerun")
        with exp:
            if not exp.open:
                continue
            with st.container(horizontal=True, gap="small"):
                st.badge(f"요리 {e['cooked']}번", icon=":material/skillet:", color="orange")
                st.badge(f"저장 {e['saved_at'][:10]}", icon=":material/bookmark:", color="gray")
            recipe_body(r, e["servings"])
            # 주 행동(만들어 봤어요)은 넓게, 되돌릴 수 없는 삭제는 작게 떨어뜨려 두고 한 번 더 묻는다
            c1, c2 = st.columns([3, 1], vertical_alignment="center")
            c1.button("만들어 봤어요", icon=":material/check:", key=f"cooked_{e['id']}", type="primary", width="stretch",
                      on_click=cooked_once, args=(e["id"], r["name"]))
            c2.button("삭제", icon=":material/delete:", key=f"delete_{e['id']}", type="tertiary", width="stretch",
                      on_click=ask_delete, args=(e["id"],))
            if ss.get("confirm_delete") == e["id"]:
                st.warning("이 레시피를 지울까요? 요리 기록도 함께 지워지고 되돌릴 수 없어요.", icon=":material/warning:")
                d1, d2 = st.columns(2)
                d1.button("지우기", icon=":material/delete_forever:", key=f"delete_yes_{e['id']}", width="stretch",
                          on_click=delete_saved, args=(e["id"], r["name"]))
                d2.button("취소", key=f"delete_no_{e['id']}", width="stretch", on_click=cancel_delete)


# ───── 3단계: 프로필 ─────
def save_profile():
    """폼 제출 콜백. 화면을 그리기 전에 저장하므로 사이드바 닉네임이 바로 바뀌고, st.rerun 없이 토스트가 뜬다."""
    try:
        updated = store.update_profile(user["id"], ss.get("profile_nick", ""), ss.get("profile_cuisine"))
    except AccountError as e:
        ss["profile_error"] = str(e)
        return
    ss.pop("profile_error", None)
    ss["opt_cuisine"] = updated["favorite_cuisine"]  # 레시피 추천 화면의 기본값도 바로 바꾼다
    st.toast(f"프로필을 저장했어요. 레시피 추천의 요리 종류 기본값이 '{updated['favorite_cuisine']}'(으)로 바뀌었어요.",
             icon=":material/check_circle:")


def page_profile():
    hero("person", "프로필", "닉네임과 즐겨 먹는 요리 종류를 정해 두면 레시피 추천의 기본값이 돼요.")
    with st.form("profile"):
        st.text_input("닉네임", value=user["nickname"], max_chars=20, key="profile_nick")
        st.pills("선호 요리 종류", CUISINES, default=user["favorite_cuisine"], required=True, key="profile_cuisine")
        st.form_submit_button("저장", icon=":material/save:", type="primary", width="stretch", on_click=save_profile)
    if ss.get("profile_error"):
        st.error(ss.pop("profile_error"), icon=":material/error:")
    with st.container(border=True):
        st.markdown("#### :material/badge: 계정")
        st.markdown(f"아이디: `{user['id']}`")
        if user["created_at"]:
            st.caption(f"가입한 날: {user['created_at'][:10]}")
        if user["demo"]:
            st.caption("체험 계정은 여러 사람이 함께 써요. 다른 사람이 저장한 레시피가 보일 수 있어요.")


PAGE_FUNCS = {PAGE_HOME: page_home, PAGE_SCAN: page_scan, PAGE_RECIPE: page_recipe, PAGE_SAVED: page_saved,
              PAGE_PROFILE: page_profile}
PAGE_FUNCS.get(ss["nav"], page_home)()

counts.markdown(f":material/nutrition: 인식한 재료 **{len(ss.get('ingredients') or [])}**개  \n"
                f":material/menu_book: 추천 레시피 **{len(ss.get('recipes') or [])}**개  \n"
                f":material/bookmarks: 저장한 레시피 **{len(store.saved_ids(user['id']))}**개")
