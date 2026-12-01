# Perfectum Patient API (perfectum-api). Owner: Perfectum demo. Build context: demos/perfectum.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PORT=8080 \
    SERVICE=api

WORKDIR /srv

COPY services/requirements.txt requirements.txt
RUN pip install --no-compile -r requirements.txt

COPY services/app ./app

RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin svc
USER 10001

EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('PORT', '8080') + '/healthz', timeout=2)"

CMD ["python", "-m", "app"]
