# Created: 2026-12-01
# 방로그 스캔 AI 서버를 Hugging Face Spaces(Docker, 무료 CPU)에서 돌린다. GitHub Pages 웹앱이 휴대폰에서도 AI를 쓰게.
# 이 폴더 내용과 Project/server 코드를 합친 것이 Space 저장소다(만들기: python Project/tools/build_space.py <Space 폴더>).
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1

# CPU 전용 PyTorch(GPU 판보다 훨씬 작다). Space 무료 하드웨어는 CPU 2개·메모리 16GB.
RUN pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .

# HorizonNet 가중치(Zillow Indoor로 학습)를 원래 출처(huggingface.co/sunset1995/HorizonNet)에서 받는다.
# 받으면 ZInD 데이터셋 이용 조건(https://github.com/zillow/zind)에 동의하는 것이다. sha256을 확인한 뒤에만 쓴다.
RUN python download_weights.py --yes && useradd -m -u 1000 user && chown -R user /app
USER user

# 공개 주소라서 남이 BAZE 크레딧을 쓰지 못하게: 방로그 웹 화면에서 온 요청만, 한 사람당 10분에 30번, 가구 찾기는 하루 200번.
# BAZE_API_KEY는 Space 설정의 Secret으로, BAZE_BASE_URL·VISION_MODEL은 Variable로 넣는다(이 파일에 키를 쓰지 않는다).
ENV REQUIRE_ORIGIN=1 RATE_LIMIT_PER_IP=30 FURNITURE_DAILY_CAP=200

EXPOSE 7860
CMD ["python", "app.py", "--host", "0.0.0.0", "--port", "7860"]
