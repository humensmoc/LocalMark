FROM python:3.12-slim
WORKDIR /app/server
COPY server/pyproject.toml /app/server/pyproject.toml
COPY server/app /app/server/app
COPY server/static /app/server/static
RUN pip install --no-cache-dir .
ENV LOCALMARK_DB_PATH=/data/localmark.sqlite3
ENV LOCALMARK_MEDIA_DIR=/data/media
ENV ALLOW_PUBLIC_REGISTER=false
ENV LOCALMARK_COOKIE_SECURE=true
VOLUME ["/data"]
EXPOSE 8000
CMD ["uvicorn", "app.asgi:app", "--host", "0.0.0.0", "--port", "8000"]
